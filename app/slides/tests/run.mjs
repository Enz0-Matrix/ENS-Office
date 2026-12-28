// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка ENS-Slides в Chromium (Playwright): правка слайдов, текст, фигуры, таблица, PPTX туда и обратно,
// демо-презентация, показ и режим докладчика, восстановление, предупреждение о шрифтах.
// Запуск: npm test (Playwright должен быть доступен). ENS_CHROMIUM=путь — свой Chromium (например, 128 для РЕД ОС 7).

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
const PORT = 5177;
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '0.0.0.0'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
  server.on('exit', () => rej(new Error('vite не запустился')));
  setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
});

const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
if (process.env.ENS_CHROMIUM) console.log(`Chromium ${browser.version()}`);
let failed = 0;
const errors = [];
const DEMO = join(here, 'fixtures', 'ens-slides-demo.pptx');

async function page() {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForFunction(() => window.ens && document.querySelector('.canvas .slide'));
  return p;
}
function eq(a, b, what) {
  const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
  if (x !== y) throw new Error(`${what}: ожидалось ${y}, получено ${x}`);
}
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
    await Promise.all(browser.contexts().map((ctx) => ctx.close()));
  }
}
const pres = (p) => p.evaluate(() => window.ens.pres());
const texts = (s) => s.objs.map((o) => (o.text?.paras ?? []).map((pa) => pa.runs.map((r) => r.text).join('')).join('/'));
const objCenter = async (p, id) => {
  const b = await p.locator(`.canvas .slide > .obj[data-id="${id}"]`).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

console.log('ENS-Slides');

await test('новая презентация: титульный слайд, подсказки в заполнителях, версия в «О программе»', async () => {
  const p = await page();
  const s = await pres(p);
  eq(s.slides.length, 1, 'один слайд');
  ok((await p.textContent('.canvas')).includes('Заголовок слайда'), 'подсказка заголовка');
  await p.evaluate(() => window.ens.run('help.about'));
  ok((await p.textContent('.backstage .bs-about')).includes(`ENS-Slides ${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version}`), 'версия в «О программе»');
});

await test('текст: двойной щелчок по заголовку, ввод, полужирный; отмена одним шагом', async () => {
  const p = await page();
  const id = (await pres(p)).slides[0].objs[0].id;
  const c = await objCenter(p, id);
  await p.mouse.dblclick(c.x, c.y);
  await p.waitForSelector('.obj.editing .ProseMirror');
  await p.keyboard.type('Годовой отчёт');
  await p.keyboard.press('Control+a');
  await p.keyboard.press('Control+b');
  await p.keyboard.press('Escape');
  const s = await pres(p);
  eq(texts(s.slides[0])[0], 'Годовой отчёт', 'текст заголовка');
  ok(s.slides[0].objs[0].text.paras[0].runs.every((r) => r.b), 'полужирный');
  ok(!(await p.textContent('.canvas')).includes('Заголовок слайда'), 'подсказка исчезла');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq(texts((await pres(p)).slides[0])[0], '', 'отмена вернула пустой заголовок');
});

await test('орфография: в надписи и в заметках докладчика; замена из меню и отмена; выключение', async () => {
  const p = await page();
  const box = await p.locator('.canvas .slide > .obj').first().boundingBox();
  await p.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await p.waitForSelector('.canvas .ProseMirror');
  await p.keyboard.type('Отчот за квартал ');
  await p.waitForFunction(() => window.ens.misspelled().includes('Отчот'), null, { timeout: 15000 });
  const pointOf = () => p.evaluate(() => {
    const r = [...CSS.highlights.get('ens-spell')][0].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  let pt = await pointOf();
  await p.mouse.click(pt.x, pt.y, { button: 'right' });
  await p.click('.list-menu button:text-is("Отчет")');
  ok((await p.textContent('.canvas .ProseMirror')).includes('Отчет за квартал'), 'слово в надписи заменено');
  await p.keyboard.press('Control+KeyZ');
  ok((await p.textContent('.canvas .ProseMirror')).includes('Отчот'), 'замена отменяется');
  await p.keyboard.press('Escape');
  await p.click('#notes');
  await p.keyboard.type('Сказать про сроки постафки. ');
  await p.waitForFunction(() => window.ens.misspelled().includes('постафки'));
  eq(await p.getAttribute('#notes', 'spellcheck'), 'false', 'в заметках проверка браузера выключена');
  pt = await p.evaluate(() => {
    const r = [...CSS.highlights.get('ens-spell')].find((r) => r.toString() === 'постафки').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const field = await p.locator('#notes').boundingBox();
  ok(pt.x > field.x && pt.x < field.x + field.width && pt.y > field.y && pt.y < field.y + field.height, 'подчёркивание лежит на самом поле');
  await p.mouse.click(pt.x, pt.y, { button: 'right' });
  await p.click('.ctx-input span:text-is("поставки")');
  eq(await p.inputValue('#notes'), 'Сказать про сроки поставки. ', 'слово в заметках заменено');
  await p.evaluate(() => window.ens.run('view.punctuation'));
  await p.waitForSelector('.ens-check button:text("Подключить модуль")');
  ok((await p.textContent('.ens-check')).includes('заметки этого слайда'), 'проверка по кнопке говорит, что проверяет');
  await p.click('.ens-check button:text("Закрыть")');
  await p.evaluate(() => window.ens.run('view.spelling'));
  await p.waitForFunction(() => !CSS.highlights.has('ens-spell') && !document.querySelector('.ens-mirror'));
  eq(await p.getAttribute('#notes', 'spellcheck'), 'true', 'выключено: проверяет браузер');
});
await test('слайды: создать, дублировать, переставить, удалить — с отменой', async () => {
  const p = await page();
  await p.keyboard.press('Control+m');
  await p.evaluate(() => window.ens.run('slide.duplicate'));
  eq((await pres(p)).slides.length, 3, 'три слайда');
  eq(await p.locator('.thumb').count(), 3, 'три миниатюры');
  await p.evaluate(() => window.ens.run('slide.up'));
  eq(await p.evaluate(() => window.ens.cur()), 1, 'слайд поднят');
  await p.evaluate(() => window.ens.run('slide.delete'));
  eq((await pres(p)).slides.length, 2, 'удалён');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq((await pres(p)).slides.length, 3, 'отмена удаления');
});

await test('фигура: вставить щелчком, перетащить мышью, изменить размер ручкой, удалить, отменить', async () => {
  const p = await page();
  await p.evaluate(() => window.ens.run('insert.shape.ellipse'));
  let s = await pres(p);
  const o = s.slides[0].objs.at(-1);
  eq([o.kind, o.geom], ['shape', 'ellipse'], 'эллипс');
  const c = await objCenter(p, o.id);
  await p.mouse.move(c.x, c.y);
  await p.mouse.down();
  await p.mouse.move(c.x + 60, c.y + 30, { steps: 5 });
  await p.mouse.up();
  s = await pres(p);
  const moved = s.slides[0].objs.at(-1);
  ok(moved.x > o.x && moved.y > o.y, `фигура сдвинулась: ${o.x},${o.y} → ${moved.x},${moved.y}`);
  const h = await p.locator('.handle[data-h="se"]').boundingBox();
  await p.mouse.move(h.x + 5, h.y + 5);
  await p.mouse.down();
  await p.mouse.move(h.x + 45, h.y + 25, { steps: 5 });
  await p.mouse.up();
  const resized = (await pres(p)).slides[0].objs.at(-1);
  ok(resized.w > moved.w && resized.h > moved.h, 'размер увеличен');
  await p.keyboard.press('Delete');
  eq((await pres(p)).slides[0].objs.length, 2, 'удалена');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq((await pres(p)).slides[0].objs.length, 3, 'отмена удаления');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq((await pres(p)).slides[0].objs.at(-1).w, moved.w, 'отмена изменения размера одним шагом');
});

await test('надпись: вставка рамкой, ввод текста, маркеры; таблица 3×2', async () => {
  const p = await page();
  await p.evaluate(() => window.ens.run('insert.text'));
  const box = await p.locator('.canvas').boundingBox();
  await p.mouse.move(box.x + 100, box.y + 100);
  await p.mouse.down();
  await p.mouse.move(box.x + 400, box.y + 160, { steps: 4 });
  await p.mouse.up();
  await p.waitForSelector('.obj.editing .ProseMirror');
  await p.keyboard.type('Первый');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Второй');
  await p.evaluate(() => window.ens.run('para.bullets'));
  await p.keyboard.press('Escape');
  const t = (await pres(p)).slides[0].objs.at(-1);
  eq(texts({ objs: [t] })[0], 'Первый/Второй', 'текст надписи');
  eq(t.text.paras.map((x) => x.bullet ?? null), [null, '•'], 'маркер у второго абзаца');
  await p.evaluate(() => window.ens.run('insert.table'));
  await p.fill('#t-cols', '3');
  await p.fill('#t-rows', '2');
  await p.click('#dialog button.primary');
  const tb = (await pres(p)).slides[0].objs.at(-1);
  eq([tb.kind, tb.table.rows.length, tb.table.cols.length], ['table', 2, 3], 'таблица 2×3');
});

await test('PPTX туда и обратно: текст, фигуры, рисунок, таблица, заметки, фон, шаги показа', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const { importPptx, exportPptx, pres } = window.ens;
    const pr = pres();
    pr.slides[0].objs[0].text.paras = [{ runs: [{ text: 'Заголовок ', b: true }, { text: 'жирный и курсив', i: true, color: '#C00000', font: 'Open Sans', size: 40 }], align: 'ctr' }];
    pr.slides[0].notes = 'Строка заметок 1\nСтрока 2';
    pr.slides[0].bg = { angle: 90, stops: [{ pos: 0, color: '#FFFFFF' }, { pos: 1, color: '#DDEBF7' }] };
    pr.media.k1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8AARAwM/xkYAEXwB/k1nJ9iAAAAAElFTkSuQmCC';
    pr.slides[0].objs.push(
      { id: 10, kind: 'shape', geom: 'roundRect', x: 100000, y: 200000, w: 3000000, h: 1000000, fill: '#70AD47', line: { color: '#000000', width: 25400, dash: 'dash' }, rot: 15, text: { paras: [{ runs: [{ text: 'В фигуре' }], align: 'ctr' }], anchor: 'ctr', defSize: 20 } },
      { id: 11, kind: 'pic', media: 'k1', x: 5000000, y: 3000000, w: 952500, h: 952500, crop: [0.1, 0, 0.2, 0] },
      { id: 12, kind: 'table', x: 600000, y: 4000000, w: 6000000, h: 740000, table: { cols: [3000000, 3000000], firstRow: true, rows: [{ h: 370000, cells: [{ text: { paras: [{ runs: [{ text: 'A' }] }] }, gridSpan: 2 }, { text: { paras: [{ runs: [] }] }, hMerge: true }] }, { h: 370000, cells: [{ text: { paras: [{ runs: [{ text: '1' }] }] }, fill: '#FFC000' }, { text: { paras: [{ runs: [{ text: '2' }] }] } }] }] } },
      { id: 13, kind: 'chart', x: 7000000, y: 300000, w: 4000000, h: 3000000, chart: { kind: 'doughnut', cats: ['а', 'б'], series: [{ name: 'Ряд', values: [3, 7] }], labels: true } },
    );
    pr.slides[0].steps = [{ show: [10], hide: [] }, { show: [], hide: [10] }];
    pr.slides[0].transition = 'fade';
    const back = importPptx(exportPptx(pr)).pres;
    return { before: pr.slides[0], after: back.slides[0], media: back.media };
  });
  const a = r.after, b = r.before;
  eq(a.objs.length, b.objs.length, 'число объектов');
  const t0 = a.objs[0].text.paras[0];
  eq(t0.runs.map((x) => [x.text, !!x.b, !!x.i, x.color ?? null, x.font ?? null, x.size ?? null]), [['Заголовок ', true, false, null, null, null], ['жирный и курсив', false, true, '#C00000', 'Open Sans', 40]], 'фрагменты заголовка');
  eq(t0.align, 'ctr', 'выравнивание');
  eq(a.notes, b.notes, 'заметки');
  eq(a.bg, b.bg, 'градиентный фон');
  const sh = a.objs.find((o) => o.id === 10);
  eq([sh.geom, sh.fill, sh.line, sh.rot, sh.x, sh.y, sh.w, sh.h], ['roundRect', '#70AD47', { color: '#000000', width: 25400, dash: 'dash' }, 15, 100000, 200000, 3000000, 1000000], 'фигура');
  const pic = a.objs.find((o) => o.id === 11);
  ok(pic.kind === 'pic' && r.media[pic.media]?.startsWith('data:image/png'), 'рисунок');
  eq(pic.crop.map((v) => Math.round(v * 100)), [10, 0, 20, 0], 'обрезка');
  const tb = a.objs.find((o) => o.id === 12).table;
  eq([tb.rows[0].cells[0].gridSpan, tb.rows[0].cells[1].hMerge, tb.rows[1].cells[0].fill, tb.cols], [2, true, '#FFC000', [3000000, 3000000]], 'таблица');
  const ch = a.objs.find((o) => o.id === 13).chart;
  eq([ch.kind, ch.cats, ch.series[0].values], ['doughnut', ['а', 'б'], [3, 7]], 'диаграмма');
  const shw = (st) => st.map(({ show, hide }) => ({ show, hide }));
  eq(shw(a.steps), shw(b.steps), 'шаги показа');
  eq(a.transition, 'fade', 'переход');
});

await test('демо-презентация: 11 слайдов, предупреждения о потерях и шрифтах, объекты на местах', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', DEMO);
  await p.waitForFunction(() => window.ens.pres().slides.length === 11);
  const s = await pres(p);
  const note = await p.textContent('#notice');
  ok(note.includes('пока не переносит') && note.includes('Исходный файл не изменится'), 'уведомление о потерях');
  await p.waitForFunction(() => document.querySelector('#notice').textContent.includes('Возможно нарушение отображения'), null, { timeout: 5000 });
  ok((await p.textContent('#notice')).includes('«ENS Шрифт Которого Нет»'), 'предупреждение о шрифте');
  ok(!(await p.textContent('#notice')).includes('«Open Sans»'), 'вложенный шрифт не назван');
  eq(s.slides[3].objs.filter((o) => o.kind === 'shape' && o.geom).length >= 8, true, 'фигуры слайда 4');
  ok(s.slides[3].objs.some((o) => o.kind === 'group' && o.children.length === 2), 'группа из двух фигур');
  eq(s.slides[4].objs.filter((o) => o.kind === 'pic').length, 3, 'три рисунка');
  ok(s.slides[4].objs.some((o) => o.crop), 'обрезка рисунка');
  const tbl = s.slides[5].objs.find((o) => o.kind === 'table').table;
  eq([tbl.rows.length, tbl.cols.length, tbl.rows[1].cells[4].rowSpan], [6, 5, 3], 'таблица с объединением');
  eq(s.slides[6].objs.filter((o) => o.kind === 'chart').map((o) => o.chart.kind), ['doughnut', 'col', 'line'], 'три диаграммы');
  eq(s.slides[9].steps.length, 3, 'три щелчка анимации');
  eq(s.slides[9].steps.map((x) => [x.show.length, x.hide.length]), [[3, 0], [1, 0], [0, 1]], 'состав шагов');
  ok(s.slides[0].notes.startsWith('Слайд 1.'), 'заметки');
  eq(s.slides[0].transition, 'fade', 'переход слайда 1');
  ok(s.slides.every((x) => x.objs.length > 0), 'на всех слайдах есть объекты');
});

await test('демо: «Сохранить» пишет новый файл, который читается обратно (исходный не трогается)', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', DEMO);
  await p.waitForFunction(() => window.ens.pres().slides.length === 11);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.keyboard.press('Control+s')]);
  ok(dl.suggestedFilename() === 'ens-slides-demo (ENS-Slides).pptx', `имя нового файла: ${dl.suggestedFilename()}`);
  const bytes = [...readFileSync(await dl.path())];
  const back = await p.evaluate((b) => { const r = window.ens.importPptx(new Uint8Array(b)).pres; return { n: r.slides.length, notes: r.slides.map((s) => s.notes.slice(0, 8)), steps: r.slides[9].steps?.length, objs: r.slides.map((s) => s.objs.length) }; }, bytes);
  const orig = await pres(p);
  eq(back.n, 11, 'слайдов');
  eq(back.notes, orig.slides.map((s) => s.notes.slice(0, 8)), 'заметки на месте');
  eq(back.steps, 3, 'шаги анимации сохранены');
  eq(back.objs, orig.slides.map((s) => s.objs.length), 'число объектов на слайдах');
});

await test('показ: F5, шаги анимации на слайде 10 как в PowerPoint, Esc — выход на текущий слайд', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', DEMO);
  await p.waitForFunction(() => window.ens.pres().slides.length === 11);
  await p.evaluate(() => window.ens.goSlide(9));
  await p.keyboard.press('Shift+F5');
  await p.waitForSelector('.show .show-slide');
  const visible = () => p.$$eval('.show .show-slide > .obj', (els) => els.filter((e) => getComputedStyle(e).visibility !== 'hidden').length);
  const all = await p.$$eval('.show .show-slide > .obj', (els) => els.length);
  eq(await visible(), all - 4, 'до щелчков четыре фигуры скрыты');
  await p.keyboard.press('ArrowRight');
  eq(await visible(), all - 1, 'первый щелчок: три фигуры');
  await p.keyboard.press('ArrowRight');
  eq(await visible(), all, 'второй щелчок: все');
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(600);
  eq(await visible(), all - 1, 'третий щелчок: первая исчезла');
  await p.keyboard.press('ArrowRight');
  eq(await p.evaluate(() => document.querySelector('.show-slide') && [...document.querySelectorAll('.thumb')].length), 11, 'следующий слайд');
  await p.keyboard.press('Escape');
  ok(!(await p.$('.show')), 'показ закрыт');
  eq(await p.evaluate(() => window.ens.cur()), 10, 'текущий слайд — последний показанный');
});

await test('режим докладчика: второе окно получает слайд, заметки и переключает показ', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', DEMO);
  await p.waitForFunction(() => window.ens.pres().slides.length === 11);
  const [pv] = await Promise.all([p.waitForEvent('popup'), p.evaluate(() => window.ens.run('show.presenter'))]);
  await pv.waitForFunction(() => document.getElementById('pv-notes')?.textContent.startsWith('Слайд 1.'));
  ok((await pv.textContent('#pv-num')).includes('Слайд 1 из 11'), 'номер слайда у докладчика');
  await pv.click('#pv-next');
  await pv.waitForFunction(() => document.getElementById('pv-num').textContent.includes('Слайд 2 из 11'));
  await p.waitForFunction(() => document.querySelector('.show .show-slide'));
  await pv.click('#pv-end');
  await p.waitForFunction(() => !document.querySelector('.show'));
});

await test('восстановление: после перезагрузки окна предлагается несохранённая презентация', async () => {
  const p = await page();
  await p.evaluate(() => window.ens.run('slide.new'));
  await p.evaluate(() => window.ens.run('slide.new'));
  await p.waitForTimeout(2000);
  await p.reload();
  await p.waitForFunction(() => window.ens && !document.getElementById('notice').hidden);
  ok((await p.textContent('#notice')).includes('несохранённая презентация'), 'предложение восстановить');
  await p.click('#notice button:has-text("Восстановить")');
  eq((await pres(p)).slides.length, 3, 'восстановлены три слайда');
});

await test('печать и PDF: каждый слайд — своя страница размера слайда', async () => {
  const p = await page();
  await p.evaluate(() => { window.ens.run('slide.new'); window.print = () => { window.__printed = document.querySelectorAll('#print-area .slide').length; }; window.ens.run('file.print'); });
  await p.waitForFunction(() => window.__printed !== undefined);
  eq(await p.evaluate(() => window.__printed), 2, 'два слайда в печати');
  ok((await p.evaluate(() => document.getElementById('print-page').textContent)).includes('1280px 720px'), 'страница 1280×720');
});

await test('переходы p14: «Призма» читается и пишется, автопереход и запрет щелчка, объёмный показ, предупреждение о замене', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'transitions.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides.length === 4);
  const s = await pres(p);
  eq(s.slides.map((x) => x.transition), ['prism', 'flip', 'vortex', 'fade'], 'виды переходов (p14 из Choice, не запасное выцветание)');
  eq([s.slides[0].trDur, s.slides[0].trArgs.dir, s.slides[0].advTm, s.slides[0].advClick], [600, 'r', 700, false], 'длительность, направление, автопереход, запрет щелчка');
  ok(s.meta.lossy.includes('переход «Вихрь» (в показе повторяется приближённо)'), 'предупреждение о приближённом «Вихре»');
  ok(!s.meta.lossy.some((x) => x.includes('Призма')), '«Призма» без предупреждения');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides.map((x) => [x.transition, x.trDur, x.trArgs?.dir, x.advTm, x.advClick]));
  eq(back, [['prism', 600, 'r', 700, false], ['flip', 600, 'l', undefined, undefined], ['vortex', 600, 'r', undefined, undefined], ['fade', undefined, undefined, undefined, undefined]].map((r) => r.map((v) => v ?? null)), 'после «сохранить → открыть» переходы те же');
  // показ: щелчок не листает слайд 1 (advClick=0), через 700 мс он сам листает, переход объёмный
  await p.keyboard.press('F5');
  await p.waitForSelector('.show .show-slide');
  await p.click('.show');
  await p.waitForTimeout(200);
  eq(await p.evaluate(() => document.querySelector('.show-slide').textContent.includes('1. Призма')), true, 'щелчок не листает');
  await p.waitForSelector('.show .tr3d');
  await p.waitForFunction(() => !document.querySelector('.tr3d') && document.querySelector('.show-slide')?.textContent.includes('2. Переворот'), null, { timeout: 4000 });
  ok(true, 'автопереход через 700 мс, куб завершился');
  await p.keyboard.press('Escape');
  // «уменьшить движение»: без объёмного перехода
  // «Упрощать движение в показе» — настройка программы
  await p.evaluate(() => localStorage.setItem('ens-slides.simpleMotion', '1'));
  await p.keyboard.press('Shift+F5');
  await p.waitForSelector('.show .show-slide');
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(100);
  eq(await p.evaluate(() => !!document.querySelector('.tr3d')), false, 'при «Упрощать движение» куба нет');
});

await test('произвольные фигуры (custGeom): ломаная, дуга, кривые, несколько контуров; формулы — прямоугольником с предупреждением; круг сохранения', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'custgeom.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides.length === 2);
  const s = await pres(p);
  const c = s.slides[0].objs.map((o) => o.custom);
  ok(c.every(Boolean), 'у четырёх фигур слайда 1 есть контуры');
  eq(c[0][0].cmds.length, 11, 'звезда: M, 9 L, Z');
  eq(c[1][0].cmds.filter((x) => x[0] === 'C').length, 3, 'дуга 270° = три кривые');
  const arcEnd = c[1][0].cmds.filter((x) => x[0] === 'C')[2];
  ok(Math.abs(arcEnd[5] - 0.5) < 1e-6 && Math.abs(arcEnd[6]) < 1e-6, 'дуга 270° по часовой от «3 часов» кончается вверху (0,5; 0)');
  eq(c[3].map((x) => [x.fill, x.stroke]), [[true, true], [false, true]], 'два контура: второй без заливки');
  ok(!s.slides[1].objs[0].custom && s.slides[1].objs[0].geom === 'rect', 'формулы: прямоугольник');
  ok(s.meta.lossy.some((x) => x.includes('с формулами')), 'предупреждение о формулах');
  ok(!s.meta.lossy.some((x) => x.startsWith('фигуры произвольной формы (')), 'нет прежнего предупреждения');
  const svgPaths = await p.evaluate(() => document.querySelectorAll('.canvas .slide svg.shape path').length);
  ok(svgPaths >= 1, 'контур нарисован');
  const back = await p.evaluate(() => { const b = window.ens.exportPptx(window.ens.pres()); const r = window.ens.importPptx(b, 'x').pres; return r.slides[0].objs.map((o) => o.custom?.length ?? 0); });
  eq(back, [1, 1, 1, 2], 'после «сохранить → открыть» контуры на месте');
});

await test('встроенные шаблоны: открываются как новая презентация, слайды и заметки на месте', async () => {
  const p = await page();
  for (const [id, n] of [['odna-mysl', 6], ['dannye', 5], ['istoriya', 5], ['priyomy', 8]]) {
    await p.evaluate((id) => window.ens.run('file.tpl.' + id), id);
    await p.waitForFunction((n) => window.ens.pres().slides.length === n, n);
    const pr = await pres(p);
    eq(pr.meta.source, 'new', `${id}: не «чужой файл», «Сохранить» не перезапишет шаблон`);
    ok(pr.slides.every((s) => s.notes), `${id}: заметки докладчика у каждого слайда`);
  }
});

await test('версия для РЕД ОС 7 (помощник): копия на диск после правки, восстановление по адресу recover, «Открыть с помощью» open', async () => {
  const calls = [];
  let snap = null;
  let spare = null;
  const mock = async (route) => {
    const req = route.request();
    const cmd = new URL(req.url()).pathname.replace('/api/', '');
    calls.push(cmd);
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (cmd === 'recovery_snapshot') { snap = req.postDataBuffer(); return json(null); }
    if (cmd === 'recovery_snapshot_xlsx') { spare = req.postDataBuffer(); return json(null); }
    if (cmd === 'recovery_load_snapshot') return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: snap });
    if (cmd === 'recovery_load_journal') return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.alloc(0) });
    if (cmd === 'recovery_list') return json([]);
    if (cmd === 'inspect_file') return json({ name: 'Док.pptx', kind: 'pptx', modified_ms: 1, size: 1, path: '/x/Док.pptx' });
    if (cmd === 'read_file') return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: readFileSync(DEMO) });
    return json(null);
  };
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.route('**/api/**', mock);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`http://127.0.0.1:${PORT}/?t=tok`);
  await p.waitForFunction(() => window.ens && document.querySelector('.canvas .slide'));
  await p.evaluate(() => window.ens.run('slide.new'));
  await p.waitForFunction(() => window.ens.pres().slides.length === 2);
  await p.waitForTimeout(2200);
  ok(calls.includes('recovery_begin') && calls.includes('recovery_snapshot'), 'копия записана в помощник после правки');
  ok(snap && snap.subarray(0, 2).toString() === 'PK', 'снимок — .pptx');
  ok(spare && spare.equals(snap), 'запасная копия для «Не сохранять» — тот же .pptx');
  // восстановление: окно открыто по адресу recover (так его открывает помощник после вопроса «Сохранить изменения?»)
  const p2 = await ctx.newPage();
  await p2.goto(`http://127.0.0.1:${PORT}/?t=tok&recover=s1/d1&title=${encodeURIComponent('Моя')}&reopen=1`);
  await p2.waitForFunction(() => window.ens && window.ens.pres().slides.length === 2, null, { timeout: 5000 });
  ok(await p2.evaluate(() => window.ens.isDirty()), 'восстановленная презентация несохранённая');
  await p2.waitForFunction(() => true);
  await p2.waitForTimeout(300);
  ok(calls.includes('recovery_discard'), 'старая копия убрана после записи новой');
  // «Открыть с помощью»: адрес open
  const p3 = await ctx.newPage();
  await p3.goto(`http://127.0.0.1:${PORT}/?t=tok&open=${encodeURIComponent('/x/Док.pptx')}`);
  await p3.waitForFunction(() => window.ens && window.ens.pres().slides.length === 11, null, { timeout: 5000 });
  ok(true, 'файл по адресу open открыт');
  // «Файл → Открыть»: открытый файл в «Последних», звёздочка добавляет в избранное, правый щелчок — меню программы
  await p3.evaluate(() => window.ens.run('file.backstage'));
  await p3.click('.bs-nav [data-go="open"]');
  eq(await p3.$$eval('.bs-recent-item b', (b) => b.map((x) => x.textContent)), ['Док'], 'последние');
  await p3.click('.bs-pin');
  eq(await p3.$$eval('.bs-recent-item', (b) => b.length), 2, 'в избранном и в последних');
  await p3.click('.bs-recent-item >> nth=0', { button: 'right' });
  ok((await p3.textContent('.list-menu')).includes('Убрать из избранного'), 'меню программы на файле');
  await p3.click('.list-menu button:has-text("Убрать из списка")');
  eq(await p3.$$eval('.bs-recent-item', (b) => b.length), 0, 'убран из списка');
  await ctx.close();
});

await test('прозрачность заливки и линий (a:alpha) и стрелки на концах линий: чтение, показ, запись обратно', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'lines.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides.length === 1 && window.ens.pres().slides[0].objs.length >= 8);
  const s = await pres(p);
  const objs = s.slides[0].objs;
  eq(objs[1].fill, '#1F6FB566', 'прозрачность 40% -> #RRGGBBAA');
  eq(objs[2].fill.stops.map((x) => x.color), ['#3A9D5D', '#3A9D5D00'], 'градиент с прозрачной остановкой');
  const lines = objs.filter((o) => o.geom === 'line' || o.geom === 'straightConnector1');
  eq(lines.map((o) => [o.line.head?.t ?? null, o.line.tail?.t ?? null]), [[null, 'triangle'], ['oval', 'stealth'], ['diamond', 'arrow'], ['triangle', 'triangle'], [null, 'oval']], 'стрелки на концах');
  eq([lines[0].line.tail.w, lines[1].line.tail.l], ['sm', 'med'], 'размеры стрелок');
  const markers = await p.evaluate(() => [document.querySelectorAll('.canvas .slide marker').length, document.querySelectorAll('.canvas .slide path[marker-end]').length]);
  eq(markers, [8, 5], 'маркеры (3 начала + 5 концов... без «none») и пути с marker-end');
  const back = await p.evaluate(() => { const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs; return [r[1].fill, r[2].fill.stops.map((x) => x.color), r.filter((o) => o.line?.tail).map((o) => [o.line.head?.t ?? null, o.line.tail.t, o.line.tail.w])]; });
  eq(back[0], '#1F6FB566', 'прозрачность после «сохранить → открыть»');
  eq(back[1], ['#3A9D5D', '#3A9D5D00'], 'градиент после круга');
  eq(back[2].length, 5, 'стрелки после круга');
  ok(!s.meta.lossy.some((x) => x.includes('стрел') || x.includes('прозрач')), 'без лишних предупреждений');
});

await test('заставка: курсор собирает E из элементов презентации, магия, закрывается сама; в автотестах без ?splash её нет', async () => {
  const p = await page();
  eq(await p.evaluate(() => document.querySelectorAll('.ens-splash').length), 0, 'без ?splash заставки нет');
  const q = await browser.contexts()[0].newPage();
  q.on('pageerror', (e) => errors.push(e.message));
  await q.goto(`http://localhost:${PORT}/?splash=1`);
  await q.waitForSelector('.ens-splash .ens-logo[data-phase="start"]');
  eq(await q.evaluate(() => [document.querySelectorAll('.ens-splash .ens-logo .e').length, document.querySelectorAll('.ens-splash .ens-logo .cur').length, document.querySelectorAll('.ens-splash .ens-logo .spark').length]), [7, 1, 5], 'семь частей (стойка, три миниатюры, строки, плеер, «мысль»), курсор, пять искр');
  ok(await q.evaluate(() => document.querySelector('.ens-splash .ens-logo .cur').getAnimations().length > 0), 'курсор анимируется');
  await q.waitForFunction(() => window.__ensSplashDone === true, null, { timeout: 10000 });
  eq(await q.evaluate(() => document.querySelectorAll('.ens-splash').length), 0, 'заставка закрылась');
});

await test('приёмы с рисунками: заливка фигуры рисунком, обрезка рисунка по фигуре, яркость и размытие, группа с поворотом и прозрачностью, фон-картинка', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'pics.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides.length === 2);
  const s = await pres(p);
  const [par, pic] = s.slides[0].objs;
  ok(par.fill && par.fill.pic && s.media[par.fill.pic], 'заливка параллелограмма рисунком');
  eq([pic.geom, pic.pfx.blur, +pic.pfx.bright.toFixed(2), +pic.pfx.contrast.toFixed(2)], ['roundRect', 1, 0.2, -0.1], 'рисунок: форма, резкость -100%, яркость, контраст');
  ok(pic.blipFx.includes('sharpenSoften') && pic.blipFx.includes('a:lum'), 'правки рисунка сохранены как в файле');
  const g = s.slides[1].objs[0];
  eq([g.kind, g.rot, g.children.length], ['group', 45, 3], 'группа повёрнута на 45°');
  ok(g.children.every((c) => c.fill === '#FFFFFF80'), 'овалы белые с прозрачностью 50%');
  ok(s.slides[1].bg && s.slides[1].bg.pic, 'фон слайда — рисунок');
  ok(!s.meta.lossy.some((x) => x.includes('заливка рисунком') || x.includes('поворот групп')), 'без лишних предупреждений');
  // показ
  const draw = await p.evaluate(() => [document.querySelectorAll('.canvas .slide svg.shape pattern image').length, getComputedStyle(document.querySelector('.canvas .slide .obj-pic .pic')).clipPath !== 'none', document.querySelector('.canvas .slide .obj-pic img').style.filter]);
  eq([draw[0], draw[1]], [1, true], 'узор-рисунок в SVG и обрезка по фигуре');
  ok(draw[2].includes('blur(') && draw[2].includes('brightness(1.2'), 'размытие и яркость как CSS-фильтр');
  await p.evaluate(() => window.ens.goSlide(1));
  await p.waitForFunction(() => document.querySelector('.canvas .slide .obj-group'));
  eq(await p.evaluate(() => document.querySelector('.canvas .slide .obj-group').style.transform), 'rotate(45deg)', 'группа повёрнута в показе');
  // круг «сохранить → открыть»
  const back = await p.evaluate(() => { const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres; const [a, b] = r.slides[0].objs; const g = r.slides[1].objs[0]; return [!!a.fill.pic, b.geom, !!b.pfx.blur, b.blipFx.includes('sharpenSoften'), g.rot, g.children[0].fill, !!r.slides[1].bg.pic]; });
  eq(back, [true, 'roundRect', true, true, 45, '#FFFFFF80', true], 'после «сохранить → открыть» всё на месте');
});

await test('анимации объектов: пресеты вход/выход/выделение/путь с временем, автостарт, показ по шагам, запись без потерь', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'anim.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides.length === 3);
  const s = await pres(p);
  const st = s.slides[0].steps;
  eq(st.length, 3, 'три щелчка');
  eq(st[0].fx.map((f) => [f.cls, f.preset, f.sub, f.start, f.delay, f.dur]), [['entr', 10, 0, 'click', 0, 500], ['entr', 2, 8, 'with', 300, 600], ['entr', 22, 8, 'after', 900, 400]], 'щелчок 1: выцветание, вылет слева с задержкой, развёртка после (900 мс)');
  eq(st[1].fx.map((f) => [f.cls, f.preset, f.start]), [['exit', 10, 'click'], ['emph', 26, 'with']], 'щелчок 2: выход и пульсация');
  eq([st[2].fx[0].cls, st[2].fx[0].path], ['path', 'M 0 0 L 0.25 0.1 E'], 'щелчок 3: путь');
  ok(s.slides[1].steps[0].auto === true && !s.slides[0].steps[0].auto, 'автостарт первого шага на слайде 2');
  ok(s.meta.lossy.some((x) => x.includes('входа №17')), 'предупреждение о непоказываемом пресете №17');
  ok(!s.meta.lossy.some((x) => x.includes('входа №10') || x.includes('№22') || x.includes('№26')), 'поддержанные пресеты без предупреждений');
  // круг «сохранить → открыть»: исходные анимации пишутся как были
  const back = await p.evaluate(() => { const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres; return r.slides.map((sl) => (sl.steps ?? []).map((t) => (t.fx ?? []).map((f) => [f.cls, f.preset, f.sub, f.start, f.delay, f.dur, f.path ?? null, !!t.auto]))); });
  const orig = await p.evaluate(() => window.ens.pres().slides.map((sl) => (sl.steps ?? []).map((t) => (t.fx ?? []).map((f) => [f.cls, f.preset, f.sub, f.start, f.delay, f.dur, f.path ?? null, !!t.auto]))));
  eq(back, orig, 'анимации после круга те же');
  // показ: щелчок запускает анимации Web Animations на объектах (без жёстких пауз: ждём состояние)
  const animCount = () => document.querySelectorAll('.show-slide > .obj').length && [...document.querySelectorAll('.show-slide > .obj')].reduce((n, o) => n + o.getAnimations().length, 0);
  await p.keyboard.press('F5');
  await p.waitForSelector('.show .show-slide');
  // Считаем запуски: закончившийся эффект снимается, и на медленной машине три сразу можно не застать.
  await p.evaluate(() => { window.__fx = 0; const run = Element.prototype.animate; Element.prototype.animate = function (...a) { if (this.matches('.show-slide > .obj')) window.__fx++; return run.apply(this, a); }; });
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => window.__fx === 3, null, { timeout: 5000 });
  ok(true, 'после щелчка 1 запущены 3 эффекта');
  await p.waitForFunction(() => [...document.querySelectorAll('.show-slide > .obj')].slice(0, 3).every((o) => o.style.visibility === ''), null, { timeout: 5000 });
  ok(true, 'A, B, C видны после щелчка 1');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.show', { state: 'detached' });
  // автостарт на слайде 2: без щелчка объект уже появляется
  await p.evaluate(() => window.ens.goSlide(1));
  await p.keyboard.press('Shift+F5');
  await p.waitForSelector('.show .show-slide');
  await p.waitForFunction((src) => new Function(`return (${src})()`)() >= 1, animCount.toString(), { timeout: 5000 });
  ok(true, 'на слайде 2 эффект идёт сам');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.show', { state: 'detached' });
});

await test('переход «Трансформация» (Morph, p159): чтение, запись с запасным выцветанием, показ: парные объекты едут, новые появляются, прежние растворяются', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'morph.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides.length === 2);
  const s = await pres(p);
  eq([s.slides[1].transition, s.slides[1].trDur, s.slides[1].trArgs.option], ['morph', 1500, 'byObject'], 'Morph из Choice, 1,5 с, по объектам');
  ok(!s.meta.lossy.some((x) => x.includes('Трансформация')), 'без предупреждения о замене');
  const back = await p.evaluate(() => { const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[1]; return [r.transition, r.trDur, r.trArgs?.option]; });
  eq(back, ['morph', 1500, 'byObject'], 'после «сохранить → открыть» Morph тот же');
  // показ: со слайда 1 на слайд 2
  await p.keyboard.press('F5');
  await p.waitForSelector('.show .show-slide');
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => document.querySelectorAll('.show-stage > .show-slide:not([data-morph-bg])').length === 2, null);
  const mid = await p.evaluate(() => {
    const el = document.querySelectorAll('.show-stage > .show-slide:not([data-morph-bg])')[0];
    const ribbon = [...el.querySelectorAll(':scope > .obj')].find((o) => o.dataset.id && o.getAnimations().length);
    return { moving: [...el.querySelectorAll(':scope > .obj')].filter((o) => o.getAnimations().some((a) => a.effect.getKeyframes().some((k) => k.left || /translate.*scale/.test(k.transform)))).length, any: !!ribbon };
  });
  eq(mid.moving, 3, 'три ленты едут');
  await p.waitForFunction(() => document.querySelectorAll('.show-stage .show-slide').length === 1, null, { timeout: 6000 });
  ok(true, 'после перехода остался один слайд');
  await p.keyboard.press('Escape');
});

await test('переход «Вихрь»: слайды режутся на плитки, по окончании остаётся новый слайд', async () => {
  const p = await page();
  await p.evaluate(() => { window.ens.run('slide.new'); window.ens.run('tr.set.vortex'); window.ens.run('tr.dur', '1000'); });
  await p.waitForSelector('[data-transition="vortex"] .tr-tile');
  const n = await p.$$eval('[data-transition="vortex"] .tr-tile', (t) => [t.length, t.every((x) => x.getAnimations().length === 1)]);
  eq(n, [120, true], 'по 60 плиток на прежний и новый слайд, все движутся');
  await p.waitForFunction(() => !document.querySelector('.tr-tile'), null, { timeout: 15000 });
  ok(true, 'плитки убраны');
});

await test('вкладка «Переходы»: галерея, параметры эффектов, время, «Применить ко всем», отмена, запись p15 и p14:dur, все переходы проигрываются', async () => {
  const p = await page();
  await p.evaluate(() => window.ens.run('slide.new'));
  await p.click('#tabs >> text=Переходы');
  const trip = () => p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides.map((s) => [s.transition ?? null, s.trArgs ?? null, s.trDur ?? null, s.advClick ?? null, s.advTm ?? null]));
  const last = async () => (await pres(p)).slides.at(-1);
  await p.evaluate(() => window.ens.run('tr.set.fallOver'));
  ok(await p.evaluate(() => !!document.querySelector('.tr-preview')), 'после выбора сразу идёт просмотр');
  eq([(await last()).transition, (await last()).trArgs, (await last()).trDur], ['prstTrans', { prst: 'fallOver' }, 1600], '«Опрокидывание» (p15)');
  await p.evaluate(() => window.ens.run('tr.opt', '1'));
  eq(await p.$eval('select[data-command="tr.opt"]', (e) => e.options[e.selectedIndex].textContent), 'Вправо', 'параметры эффектов');
  await p.evaluate(() => { window.ens.run('tr.dur', '2000'); window.ens.run('tr.onClick'); window.ens.run('tr.adv', '3000'); });
  eq((await trip()).at(-1), ['prstTrans', { prst: 'fallOver', invX: '1' }, 2000, false, 3000], 'после записи и чтения то же');
  await p.evaluate(() => window.ens.run('tr.set.push'));
  await p.evaluate(() => window.ens.run('tr.opt', '1'));
  eq((await trip()).at(-1).slice(0, 3), ['push', { dir: 'u' }, 1000], 'обычный переход с точной длительностью');
  await p.evaluate(() => window.ens.run('tr.all'));
  const all = await trip();
  eq(all[0], all.at(-1), '«Применить ко всем»');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq((await pres(p)).slides[0].transition ?? null, null, 'отмена');
  // каждый переход из галереи проигрывается на холсте без ошибок и убирает за собой
  const ids = await p.$$eval('select[data-command="tr.kind"] option', (os) => os.map((o) => o.value).filter((v) => v !== 'none' && v !== 'other'));
  for (const id of ids) {
    await p.evaluate((i) => window.ens.run(`tr.set.${i}`), id);
    await p.evaluate(() => document.querySelector('.tr-preview')?.getAnimations({ subtree: true }).forEach((a) => a.finish()));
    await p.waitForSelector('.tr-preview', { state: 'detached', timeout: 3000 });
    const back = (await trip()).at(-1);
    const now = await last();
    eq(back.slice(0, 2), [now.transition, now.trArgs ?? null], `${id}: запись и чтение`);
  }
  await p.evaluate(() => window.ens.run('tr.none'));
  eq((await last()).transition ?? null, null, '«Нет»');
});

await test('темы оформления (общий набор): окно «Вид → Тема», все темы включаются, фон под слайдом следует за темой, меню «Файл» доступно под гирляндой', async () => {
  const p = await page();
  await p.evaluate(() => window.ens.run('view.theme'));
  await p.waitForSelector('.theme-row');
  const names = await p.$$eval('.theme-row b', (bs) => bs.map((b) => b.textContent.replace('✓ ', '')));
  ok(names.length >= 13 && names.includes('Классическая') && names.some((n) => n.includes('Новогодняя')) && names.some((n) => n.includes('Осенняя')), 'в списке общий набор тем: ' + names.length);
  const stage = (th) => p.evaluate(() => [document.documentElement.dataset.theme ?? 'classic', getComputedStyle(document.querySelector('.stage')).backgroundColor]);
  const classic = await stage();
  await p.click('.theme-row:has-text("Тёмная")');
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  const dark = await stage();
  ok(classic[1] !== dark[1] && (dark[1].startsWith('color(') ? dark[1].match(/[\d.]+/g).slice(0, 3).map((v) => +v * 255) : dark[1].match(/\d+/g).slice(0, 3).map(Number)).every((v) => v < 80), 'фон под слайдом в тёмной теме тёмный, не светло-серый: ' + dark[1]);
  await p.waitForSelector('.theme-row');
  await p.click('.theme-row:has-text("Новогодняя")');
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'newyear');
  await p.click('.dlg-actions .primary');
  await p.waitForFunction(() => document.getElementById('dialog').hidden);
  await p.click('.tab.file');
  await p.waitForSelector('.backstage:not([hidden])');
  ok(true, 'меню «Файл» открывается под гирляндой');
  await p.keyboard.press('Escape');
  // выбранная тема переживает перезагрузку
  await p.reload();
  await p.waitForFunction(() => window.ens && document.querySelector('.canvas .slide'));
  eq(await p.evaluate(() => document.documentElement.dataset.theme), 'newyear', 'тема сохранилась');
});

await test('панель анимаций: добавить эффекты объектам, область со списком, запуск, порядок, длительность, удаление, отмена, запись и чтение, просмотр', async () => {
  const p = await page();
  const fxs = () => p.evaluate(() => (window.ens.pres().slides[0].steps ?? []).flatMap((st) => (st.fx ?? []).map((f) => [f.id, f.cls, f.preset, f.start, f.delay, f.dur, f.sub])));
  const objs = await p.$$('.canvas .slide > .obj');
  ok(objs.length >= 2, 'на титульном слайде два объекта');
  const ids = await p.evaluate(() => [...document.querySelectorAll('.canvas .slide > .obj')].map((o) => +o.dataset.id));
  await p.click(`.canvas .slide > .obj[data-id="${ids[0]}"]`);
  await p.evaluate(() => window.ens.run('anim.set.1')); // вход: выцветание
  eq(await fxs(), [[ids[0], 'entr', 10, 'click', 0, 500, 0]], 'выцветание для первого объекта');
  await p.click(`.canvas .slide > .obj[data-id="${ids[1]}"]`);
  await p.evaluate(() => window.ens.run('anim.set.2')); // вход: вылет
  eq((await fxs()).map((f) => [f[0], f[1], f[2], f[3], f[6]]), [[ids[0], 'entr', 10, 'click', 0], [ids[1], 'entr', 2, 'click', 4]].map((r) => r), 'вылет снизу у второго объекта (по щелчку)');
  await p.evaluate(() => window.ens.run('anim.pane'));
  await p.waitForSelector('.animpane:not([hidden]) .ap-row');
  eq(await p.$$eval('.ap-row', (r) => r.length), 2, 'в области два эффекта');
  ok((await p.textContent('.ap-row.on')).includes('Вылет'), 'выбран эффект выделенного объекта');
  // запуск «с предыдущим», задержка и длительность
  await p.evaluate(() => { window.ens.run('anim.start', 'with'); });
  await p.evaluate(() => { window.ens.run('anim.delay', '500'); window.ens.run('anim.dur', '1000'); window.ens.run('anim.dir', '8'); });
  const f2 = await fxs();
  eq([f2[1][3], f2[1][4], f2[1][5], f2[1][6], (await p.evaluate(() => window.ens.pres().slides[0].steps.length))], ['with', 500, 1000, 8, 1], 'с предыдущим, задержка 0,5 с, 1 с, слева; один щелчок');
  // порядок
  await p.evaluate(() => window.ens.run('anim.up'));
  eq((await fxs()).map((f) => f[0]), [ids[1], ids[0]], 'порядок изменён');
  // удалить и отменить
  await p.evaluate(() => window.ens.run('anim.remove'));
  eq((await fxs()).length, 1, 'эффект удалён');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq((await fxs()).length, 2, 'отмена вернула эффект');
  // запись и чтение
  const back = await p.evaluate(() => { const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0]; return (r.steps ?? []).flatMap((st) => (st.fx ?? []).map((f) => [f.id, f.cls, f.preset, f.start, f.delay, f.dur, f.sub])); });
  eq(back, await fxs(), 'после «сохранить → открыть» эффекты те же');
  // просмотр на слайде
  await p.evaluate(() => window.ens.run('anim.preview'));
  await p.waitForFunction(() => [...document.querySelectorAll('.canvas .slide > .obj')].some((o) => o.getAnimations().length), null, { timeout: 4000 });
  ok(true, 'просмотр запустил анимации на слайде');
  await p.waitForFunction(() => ![...document.querySelectorAll('.canvas .slide > .obj')].some((o) => o.getAnimations().length), null, { timeout: 8000 });
  ok(true, 'после просмотра слайд вернулся в прежний вид');
});

await test('правка анимаций не теряет незнакомые эффекты, «по буквам», абзацы, триггеры и повторы', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'anim-raw.pptx'));
  await p.waitForFunction(() => (window.ens.pres().slides[0].steps ?? []).filter((x) => x.trigger == null).length === 2);
  const [a] = await p.evaluate(() => window.ens.pres().slides[0].steps.map((st) => st.fx[0].id));
  // правка: выбрать первый эффект, удлинить вдвое и переставить вниз
  await p.click(`.canvas .slide > .obj[data-id="${a}"]`);
  await p.evaluate(() => { window.ens.run('anim.pane'); window.ens.run('anim.dur', '1000'); window.ens.run('anim.down'); });
  eq(await p.evaluate(() => window.ens.pres().slides[0].timingRaw ?? null), null, 'список правили: пишется заново');
  const r = await p.evaluate(() => { const s = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0]; return { raw: s.timingRaw, fx: s.steps.filter((x) => x.trigger == null).map((st) => [st.fx[0].preset, st.fx[0].dur, st.fx[0].delay]), trig: s.steps.filter((x) => x.trigger != null).length, extra: s.timingExtra }; });
  eq(r.fx, [[10, 500, 0], [34, 1000, 0]], 'порядок и длительности');
  eq(r.trig, 1, 'триггер читается снова');
  for (const part of ['presetID="34"', 'repeatCount="2000"', 'type="lt"', 'animRot by="1500000"', 'delay="200"', 'pRg st="0"', 'interactiveSeq', 'evt="onClick"', 'bldP']) ok(r.raw.includes(part), `сохранено: ${part}`);
  
  const ids = [...r.raw.matchAll(/<(?:\w+:)?cTn\b[^>]*?\sid="(\d+)"/g)].map((m) => m[1]);
  eq(ids.length, new Set(ids).size, 'номера узлов времени не повторяются');
});

await test('эффекты входа и выхода: каждый из галереи пишется, читается без предупреждений и проигрывается со всеми параметрами', async () => {
  const p = await page();
  const id = await p.evaluate(() => +document.querySelector('.canvas .slide > .obj').dataset.id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`);
  await p.click('#tabs >> text=Анимация');
  const count = await p.evaluate(async () => {
    const bad = [];
    let n = 0;
    for (let i = 0; i < 60; i++) {
      window.ens.run(`anim.set.${i}`);
      const fx = window.ens.pres().slides[0].steps?.[0]?.fx?.[0];
      if (!fx || (fx.cls !== 'entr' && fx.cls !== 'exit')) continue;
      const sel = document.querySelector('select[data-command="anim.dir"]');
      const dirs = sel.disabled ? [null] : [...sel.options].map((o) => o.value);
      for (const d of dirs) {
        if (d) window.ens.run('anim.dir', d);
        const now = window.ens.pres().slides[0].steps[0].fx[0];
        const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres;
        const back = r.slides[0].steps[0].fx[0];
        const same = ['cls', 'preset', 'sub', 'dur'].every((k) => back[k] === now[k]);
        if (!same || r.meta.lossy.some((x) => x.includes('анимации'))) bad.push(`${now.cls} ${now.preset}/${now.sub}: ${JSON.stringify(back.cls + ' ' + back.preset + '/' + back.sub)}`);
        window.ens.run('anim.preview');
        await new Promise((res) => setTimeout(res, 330));
        const el = document.querySelector('.canvas .slide > .obj');
        if (now.dur && !el.getAnimations().length) bad.push(`${now.cls} ${now.preset}/${d}: не проигрывается`);
        n++;
      }
    }
    return { n, bad };
  });
  eq(count.bad, [], 'все эффекты');
  ok(count.n > 60, `проверено вариантов: ${count.n}`);
});

await test('настройки эффекта: сглаживание, повтор, автореверс, перемотка — в ленте, в файле и в просмотре; у эффекта из файла тоже', async () => {
  const p = await page();
  const trip = () => p.evaluate(() => { const f = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].steps[0].fx[0]; return [f.preset, f.accel ?? 0, f.decel ?? 0, f.repeat ?? 1, !!f.autoRev, !!f.rewind]; });
  const set = () => p.evaluate(() => { for (const [k, v] of [['smooth', 'both'], ['repeat', '3'], ['autoRev', '1'], ['rewind', '1']]) window.ens.run(`anim.${k}`, v); });
  const id = await p.evaluate(() => +document.querySelector('.canvas .slide > .obj').dataset.id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`);
  await p.click('#tabs >> text=Анимация');
  await p.evaluate(() => window.ens.run('anim.set.1'));
  await set();
  eq(await trip(), [10, 0.5, 0.5, 3, true, true], 'новый эффект');
  eq(await p.$eval('select[data-command="anim.repeat"]', (e) => e.value), '3', 'поле вкладки');
  await p.evaluate(() => window.ens.run('anim.preview'));
  await p.waitForFunction(() => document.querySelector('.canvas .slide > .obj').getAnimations().some((a) => a.effect.getTiming().iterations === 6 && a.effect.getTiming().direction === 'alternate'), null, { timeout: 4000 });
  await p.evaluate(() => window.ens.run('anim.repeat', '-1'));
  eq((await trip())[3], -1, 'до конца слайда');
  // эффект из файла (незнакомый): настройки меняются, поведение остаётся
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'anim-raw.pptx'));
  await p.waitForFunction(() => (window.ens.pres().slides[0].steps ?? []).filter((x) => x.trigger == null).length === 2);
  const a = await p.evaluate(() => window.ens.pres().slides[0].steps[0].fx[0]);
  eq([a.preset, a.repeat], [34, 2], 'повтор из файла прочитан');
  await p.click(`.canvas .slide > .obj[data-id="${a.id}"]`);
  await p.evaluate(() => { window.ens.run('anim.pane'); window.ens.run('anim.repeat', '1'); window.ens.run('anim.smooth', 'out'); });
  const raw = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].timingRaw);
  ok(!raw.includes('repeatCount') && raw.includes('decel="100000"') && raw.includes('animRot by="1500000"'), 'повтор снят, сглаживание записано, поведение на месте');
});

await test('анимация по абзацам: пункты списка появляются по щелчку, сохраняются (txEl, build="p"), «Весь объект» возвращает', async () => {
  const p = await page();
  await p.evaluate(() => {
    window.ens.run('slide.new');
    const pr = window.ens.pres();
    pr.slides[1].objs[1].text.paras = ['Первый', 'Второй', 'Третий'].map((t) => ({ bullet: '•', runs: [{ text: t }] }));
    window.ens.goSlide(0); window.ens.goSlide(1);
  });
  await p.click('.canvas .slide > .obj[data-id="3"]', { position: { x: 5, y: 5 } });
  await p.click('#tabs >> text=Анимация');
  await p.evaluate(() => { window.ens.run('anim.set.1'); window.ens.run('anim.build', 'para'); });
  const fx = () => p.evaluate(() => window.ens.pres().slides[1].steps.map((st) => [st.show.length, ...st.fx.map((f) => f.para ?? null)]));
  eq(await fx(), [[0, 0], [0, 1], [0, 2]], 'три щелчка по абзацу, объект целиком не прячется');
  const r = await p.evaluate(() => { const s = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[1]; return { fx: s.steps.map((st) => [st.show.length, ...st.fx.map((f) => f.para ?? null)]), raw: s.timingRaw }; });
  eq(r.fx, [[0, 0], [0, 1], [0, 2]], 'после записи и чтения');
  ok(r.raw.includes('build="p"') && r.raw.includes('pRg st="2" end="2"'), 'формат PowerPoint');
  await p.keyboard.press('F5');
  await p.waitForSelector('.show .show-slide');
  const vis = () => p.$$eval('.show-slide .obj[data-id="3"] .paras > *', (els) => els.map((e) => getComputedStyle(e).visibility));
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => document.querySelector('.show-slide .obj[data-id="3"]') && !document.querySelector('.tr-box'));
  eq(await vis(), ['hidden', 'hidden', 'hidden'], 'до щелчков пунктов нет');
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => getComputedStyle(document.querySelector('.show-slide .obj[data-id="3"] .paras > *')).visibility === 'visible');
  eq(await vis(), ['visible', 'hidden', 'hidden'], 'первый пункт');
  await p.keyboard.press('Escape');
  await p.evaluate(() => window.ens.run('anim.build', 'all'));
  eq(await fx(), [[1, null]], '«Весь объект» — один эффект');
});

await test('выделение и фигурные пути: пишутся и читаются с теми же названиями, круг в просмотре идёт по кривой', async () => {
  const p = await page();
  const id = await p.evaluate(() => +document.querySelector('.canvas .slide > .obj').dataset.id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`);
  await p.click('#tabs >> text=Анимация');
  await p.evaluate(() => window.ens.run('anim.pane'));
  const n = await p.evaluate(() => [...Array(80).keys()]);
  const bad = [];
  let done = 0;
  for (const i of n) {
    const r = await p.evaluate((k) => {
      window.ens.run(`anim.set.${k}`);
      const fx = window.ens.pres().slides[0].steps?.[0]?.fx?.[0];
      if (!fx || (fx.cls !== 'path' && fx.cls !== 'emph')) return null;
      const name = () => document.querySelector('.ap-row small')?.textContent;
      const before = name();
      const got = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres;
      const b = got.slides[0].steps[0].fx[0];
      return { ok: b.preset === fx.preset && b.path === fx.path && b.dur === fx.dur && !got.meta.lossy.some((x) => x.includes('анимации')), before };
    }, i);
    if (!r) continue;
    done++;
    if (!r.ok || r.before.startsWith('Путь,') || r.before.startsWith('Эффект №')) bad.push(`${i} ${r.before}`);
  }
  eq(bad, [], 'все выделения и пути');
  ok(done >= 17, `проверено: ${done}`);
  await p.evaluate(() => { const i = [...Array(80).keys()].find((k) => { window.ens.run(`anim.set.${k}`); return window.ens.pres().slides[0].steps[0].fx[0].path?.includes('C 0.0552'); }); return i; });
  await p.evaluate(() => window.ens.run('anim.preview'));
  await p.waitForFunction(() => document.querySelector('.canvas .slide > .obj').getAnimations().some((a) => a.effect.getKeyframes().length > 60), null, { timeout: 4000 });
});

await test('«Формат по образцу»: с объекта на объект и из текста в текст, отмена, Esc; «Что нового» из меню', async () => {
  const p = await page();
  const [a, b] = await p.$$eval('.canvas .slide > .obj', (els) => els.map((e) => +e.dataset.id));
  await p.evaluate(() => { const o = window.ens.pres().slides[0].objs; o[0].fill = '#FF0000'; o[0].text.paras = [{ align: 'r', runs: [{ text: 'Образец', b: true, color: '#00FF00' }] }]; o[1].text.paras = [{ runs: [{ text: 'Цель' }] }]; window.ens.goSlide(0); });
  const click = (id) => p.click(`.canvas .slide > .obj[data-id="${id}"]`, { position: { x: 5, y: 5 } });
  await click(a);
  await p.evaluate(() => window.ens.run('format.painter'));
  await click(b);
  const target = () => p.evaluate(() => { const o = window.ens.pres().slides[0].objs[1]; return [o.fill ?? null, o.text.paras[0].align ?? null, o.text.paras[0].runs[0].b ?? null, o.text.paras[0].runs[0].color ?? null, o.text.paras[0].runs[0].text]; });
  eq(await target(), ['#FF0000', 'r', true, '#00FF00', 'Цель'], 'оформление и шрифт перенесены, текст на месте');
  ok(!(await p.evaluate(() => document.body.classList.contains('painter-on'))), 'один раз');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq(await target(), [null, null, null, null, 'Цель'], 'отмена');
  await click(a);
  await p.evaluate(() => window.ens.run('format.painter'));
  await p.keyboard.press('Escape');
  ok(!(await p.evaluate(() => document.body.classList.contains('painter-on'))), 'Esc выключает');
  await p.evaluate(() => window.ens.run('help.whatsNew'));
  await p.waitForFunction(() => document.body.textContent.includes('Что нового'));
});

await test('триггер: эффект по щелчку на объект — в ленте, области, файле и показе; обычный порядок слайда не задет', async () => {
  const p = await page();
  await p.evaluate(() => { const o = window.ens.pres().slides[0].objs; o[0].fill = '#FF0000'; o[1].fill = '#00FF00'; window.ens.goSlide(0); });
  const [a, b] = await p.$$eval('.canvas .slide > .obj', (els) => els.map((e) => +e.dataset.id));
  await p.click(`.canvas .slide > .obj[data-id="${b}"]`, { position: { x: 5, y: 5 } });
  await p.click('#tabs >> text=Анимация');
  await p.evaluate((on) => { window.ens.run('anim.set.1'); window.ens.run('anim.pane'); window.ens.run('anim.trigger', String(on)); }, a);
  const steps = () => p.evaluate(() => window.ens.pres().slides[0].steps.map((s) => [s.trigger ?? null, s.fx.map((f) => f.id)]));
  eq(await steps(), [[a, [b]]], 'шаг по триггеру');
  ok((await p.textContent('.ap-trig')).startsWith('Триггер:'), 'заголовок триггера в области');
  eq(await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].steps.map((s) => [s.trigger ?? null, s.fx.map((f) => f.id)])), [[a, [b]]], 'после записи и чтения');
  await p.keyboard.press('F5');
  const vis = () => p.$eval(`.show-slide .obj[data-id="${b}"]`, (e) => getComputedStyle(e).visibility);
  await p.waitForSelector('.show .show-slide');
  eq(await vis(), 'hidden', 'до щелчка по триггеру скрыт');
  await p.click(`.show-slide .obj[data-id="${a}"]`, { position: { x: 5, y: 5 } });
  eq(await vis(), 'visible', 'щелчок по триггеру показал');
  ok(await p.$('.show-slide'), 'показ не пролистнулся');
  await p.keyboard.press('Escape');
  await p.evaluate(() => window.ens.run('anim.trigger', '0'));
  eq(await steps(), [[null, [b]]], '«Без триггера» возвращает в порядок слайда');
});

await test('«Шрифт»: зачёркнутый, над- и подстрочный, выделение, размер, регистр, очистка, окно; специальная вставка; в тексте и на объекте, с записью в файл', async () => {
  const p = await page();
  await p.evaluate(() => { window.ens.pres().slides[0].objs[0].text.paras = [{ runs: [{ text: 'привет мир. ещё раз', size: 20 }] }]; window.ens.goSlide(0); });
  const id = await p.evaluate(() => window.ens.pres().slides[0].objs[0].id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`, { position: { x: 5, y: 5 } });
  const runs = () => p.evaluate(() => window.ens.pres().slides[0].objs[0].text.paras[0].runs);
  await p.evaluate(() => { for (const c of ['format.strike', 'format.superscript', 'format.subscript', 'format.sizeUp']) window.ens.run(c); window.ens.run('format.highlight', '#FFFF00'); window.ens.run('format.case', 'sentence'); });
  eq(await runs(), [{ text: 'Привет мир. Ещё раз', size: 24, strike: true, base: 'sub', hl: '#FFFF00' }], 'по объекту');
  eq(await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs[0].text.paras[0].runs[0]), { text: 'Привет мир. Ещё раз', size: 24, strike: true, base: 'sub', hl: '#FFFF00' }, 'после записи и чтения');
  await p.evaluate(() => window.ens.run('format.clear'));
  eq(await runs(), [{ text: 'Привет мир. Ещё раз' }], 'очистка');
  // в тексте: слово под курсором и выделение
  await p.dblclick(`.canvas .slide > .obj[data-id="${id}"]`);
  await p.keyboard.press('Control+a');
  await p.evaluate(() => { window.ens.run('format.case', 'upper'); window.ens.run('format.strike'); });
  await p.keyboard.press('Escape');
  eq(await runs(), [{ text: 'ПРИВЕТ МИР. ЕЩЁ РАЗ', strike: true }], 'в тексте');
  await p.evaluate(() => window.ens.run('format.fontDialog'));
  await p.check('#f-sup');
  await p.click('.modal button.primary');
  eq((await runs())[0].base, 'sup', 'окно «Шрифт»');
  const n = await p.evaluate(() => window.ens.pres().slides[0].objs.length);
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.evaluate(() => navigator.clipboard.writeText('раз\nдва'));
  await p.evaluate(() => window.ens.run('edit.pasteSpecial'));
  await p.click('.modal button:has-text("Только текст")');
  await p.waitForFunction((n) => window.ens.pres().slides[0].objs.length === n + 1, n);
  eq(await p.evaluate(() => window.ens.pres().slides[0].objs.at(-1).text.paras.map((x) => x.runs[0].text)), ['раз', 'два'], 'только текст');
});

await test('лента «Главной»: три ряда шрифта, над/подстрочный только на широком, меню «Вставить» и «Регистр»', async () => {
  const p = await page();
  const shown = () => p.$$eval('#ribbon [data-command="format.superscript"]', (e) => getComputedStyle(e[0]).display !== 'none');
  for (const [w, wide] of [[1024, false], [1600, true]]) {
    await p.setViewportSize({ width: w, height: 800 });
    const rows = await p.$$eval('#ribbon .items:has(> [data-command="format.fontName"]) > *', (els) => new Set(els.filter((e) => e.offsetParent).map((e) => Math.round((e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2) / 10))).size);
    eq(rows, 3, `три ряда при ширине ${w}`);
    eq(await shown(), wide, `надстрочный при ширине ${w}`);
  }
  await p.click('#ribbon .large-split .split-arrow');
  ok((await p.textContent('.list-menu')).includes('Специальная вставка'), 'меню «Вставить»');
  await p.mouse.click(5, 500);
  await p.click('#ribbon [data-command="format.caseMenu"]');
  ok((await p.textContent('.list-menu')).includes('ВСЕ ПРОПИСНЫЕ'), 'меню «Регистр»');
});

await test('меню «Файл», «О программе», правый щелчок, «У. Болт», «Анимация» без прокрутки', async () => {
  const p = await page();
  await p.click('#tabs >> text=Файл');
  for (const t of ['Сведения', 'Создать', 'Открыть', 'Параметры']) ok((await p.textContent('.bs-nav')).includes(t), `раздел «${t}»`);
  ok(await p.$('.bs-about img.bs-logo'), 'логотип');
  await p.click('.bs-nav [data-go="options"]');
  await p.check('.bs-body label:has-text("Болт") input');
  ok(await p.$('.bolt'), 'помощник появился');
  await p.keyboard.press('Escape');
  ok(await p.$eval('.backstage', (e) => e.hidden), 'Esc закрывает');
  await p.evaluate(() => { window.ens.pres().slides[0].objs[0].text.paras = [{ runs: [{ text: 'мелко', size: 10 }] }]; window.ens.goSlide(0); });
  await p.waitForFunction(() => document.querySelector('.bolt-bubble')?.textContent.includes('14 пт'));
  const id = await p.evaluate(() => window.ens.pres().slides[0].objs[0].id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`, { button: 'right', position: { x: 5, y: 5 } });
  ok((await p.textContent('.list-menu')).includes('Формат по образцу'), 'меню объекта');
  await p.keyboard.press('Escape');
  await p.click('.thumb', { button: 'right' });
  ok((await p.textContent('.list-menu')).includes('Дублировать слайд'), 'меню слайда');
  await p.keyboard.press('Escape');
  eq(await p.evaluate(() => !document.querySelector('#tabs').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))), true, 'меню браузера подавлено');
  await p.setViewportSize({ width: 1366, height: 768 });
  await p.click('#tabs >> text=Анимация');
  ok(await p.$eval('#ribbon', (e) => e.scrollWidth <= e.clientWidth), '«Анимация» помещается');
});

await test('макет «Два объекта»: правая колонка на уровне левой; пятиугольник и сердце своей формы; незнакомая фигура названа', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'ph-two.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides[0].objs.length === 6);
  const s = await pres(p);
  const [l, r] = s.slides[0].objs.filter((o) => o.ph && o.ph !== 'title');
  eq([r.y, r.text.anchor ?? 't', r.text.defColor ?? null], [l.y, l.text.anchor ?? 't', l.text.defColor ?? null], 'колонки одинаковы по высоте, привязке и цвету');
  ok(s.meta.lossy.some((x) => x.includes('cloud')) && !s.meta.lossy.some((x) => x.includes('heart')), 'предупреждение только о незнакомой фигуре');
  const d = await p.$$eval('.canvas .slide .obj-shape svg path', (els) => els.map((e) => e.getAttribute('d')));
  ok(d[0].split('L').length === 4 && d[1].includes('C') && !d[2].includes('C'), 'пятиугольник о пяти вершинах, сердце из кривых');
  eq(await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs.slice(-3).map((o) => o.geom)), ['pentagon', 'heart', 'cloud'], 'виды фигур сохраняются');
});

await test('диаграмма: двойной щелчок открывает данные и оформление; правки видны, сохраняются, отменяются', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', DEMO);
  await p.waitForFunction(() => window.ens.pres().slides.some((s) => s.objs.some((o) => o.chart)));
  const at = await p.evaluate(() => { const i = window.ens.pres().slides.findIndex((s) => s.objs.some((o) => o.chart)); window.ens.goSlide(i); return { i, id: window.ens.pres().slides[i].objs.find((o) => o.chart).id }; });
  const chart = () => p.evaluate((a) => window.ens.pres().slides[a.i].objs.find((o) => o.id === a.id).chart, at);
  const was = await chart();
  await p.dblclick(`.canvas .slide > .obj[data-id="${at.id}"]`);
  await p.fill('#ch-title', 'Новое название');
  await p.fill('[data-v="0,0"]', '123');
  await p.selectOption('#ch-kind', 'line');
  await p.click('#ch-row');
  await p.click('#chartpane .dlg-actions button.primary');
  const c = await chart();
  eq([c.title, c.kind, c.series[0].values[0], c.cats.length], ['Новое название', 'line', 123, was.cats.length + 1], 'изменено');
  const back = await p.evaluate((a) => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[a.i].objs.find((o) => o.chart).chart, at);
  eq([back.title, back.kind, back.series[0].values[0], back.cats.length], ['Новое название', 'line', 123, was.cats.length + 1], 'после записи и чтения');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq((await chart()).series[0].values[0], was.series[0].values[0], 'отмена');
});

await test('диаграмма из файла: нетронутая пишется с той же разметкой и книгой Excel; изменённая — с новой книгой и предупреждением', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'chart-book.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides[0].objs.some((o) => o.chart));
  ok(!(await pres(p)).meta.lossy.some((x) => x.includes('книги Excel')), 'предупреждения о потере книги нет');
  const trip = () => p.evaluate(() => {
    const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres;
    const c = r.slides[0].objs.find((o) => o.chart).chart;
    return { xml: c.src.xml, wb: r.media[c.src.wb] ?? '', values: c.series[0].values };
  });
  const orig = await p.evaluate(() => { const pr = window.ens.pres(); const c = pr.slides[0].objs.find((o) => o.chart).chart; return { xml: c.src.xml, wb: pr.media[c.src.wb] }; });
  const same = await trip();
  ok(same.xml === orig.xml && same.wb === orig.wb, 'та же разметка и та же книга');
  await p.evaluate(() => { window.ens.pres().slides[0].objs.find((o) => o.chart).chart.series[0].values[0] = 99; });
  const edited = await trip();
  ok(edited.values[0] === 99 && edited.wb && edited.wb !== orig.wb && edited.xml.includes('$B$2'), 'новая книга с новыми данными и ссылками на неё');
  ok(edited.xml.includes('<c:majorGridlines') && edited.xml.includes('sz="1800"') && edited.xml.includes('crosses val="autoZero"'), 'оформление из файла на месте');
  await p.evaluate(() => { const c = window.ens.pres().slides[0].objs.find((o) => o.chart).chart; c.title = 'Итоги'; c.cats.push('Мар'); c.series[0].values.push(7); c.series.push({ name: 'Прогноз', values: [1, 2, 3], color: '#FF0000' }); });
  const more = await p.evaluate(() => { const c = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs.find((o) => o.chart).chart; return [c.title, c.cats, c.series.length, c.series.at(-1).name, c.series.at(-1).color, c.series[0].values.at(-1), c.src.xml.includes('<c:majorGridlines')]; });
  eq(more, ['Итоги', ['Янв', 'Фев', 'Мар'], 2 + (orig.xml.match(/<c:ser>/g).length - 1), 'Прогноз', '#FF0000', 7, true], 'добавленные ряд, категория и название');
  await p.evaluate(() => { window.ens.pres().slides[0].objs.find((o) => o.chart).chart.kind = 'pie'; });
  let asked = '';
  p.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await p.evaluate(() => window.ens.run('file.save'));
  await p.waitForTimeout(200);
  ok(asked.includes('книгой Excel'), 'перед сохранением предупреждение');
});

await test('«Размер и положение» и «Обрезка»: точные значения, угол, ручки режут рисунок без растяжения, запись', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'pics.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides.some((s) => s.objs.some((o) => o.kind === 'pic')));
  const { i, id } = await p.evaluate(() => { const i = window.ens.pres().slides.findIndex((s) => s.objs.some((o) => o.kind === 'pic')); window.ens.goSlide(i); const o = window.ens.pres().slides[i].objs.find((o) => o.kind === 'pic'); delete o.crop; delete o.rot; window.ens.goSlide(i); return { i, id: o.id }; });
  const pic = () => p.evaluate(([i, id]) => { const o = window.ens.pres().slides[i].objs.find((o) => o.id === id); return { x: o.x, w: o.w, h: o.h, rot: o.rot ?? 0, crop: o.crop ?? null }; }, [i, id]);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`);
  ok(await p.isVisible('#tabs >> text=Формат объекта'), 'вкладка «Формат объекта»');
  const a = await pic();
  await p.evaluate(() => window.ens.run('format.crop'));
  const h = await p.locator('.handle.crop[data-h="w"]').boundingBox();
  await p.mouse.move(h.x + 5, h.y + 5);
  await p.mouse.down();
  await p.mouse.move(h.x + 45, h.y + 5, { steps: 5 });
  await p.mouse.up();
  const b = await pic();
  ok(b.w < a.w && b.x > a.x && b.h === a.h && b.crop[0] > 0 && Math.abs(b.w / (1 - b.crop[0]) - a.w) < 20000, 'обрезано слева, масштаб тот же');
  await p.evaluate(() => window.ens.run('format.size'));
  for (const [k, v] of [['rot', '30'], ['cl', '0'], ['w', '10']]) { await p.fill(`#of-${k}`, v); await p.press(`#of-${k}`, 'Enter'); }
  ok(await p.evaluate(() => !document.querySelector('.modal')), 'настройки без отдельного окна');
  const c = await pic();
  eq([c.rot, c.w, c.crop], [30, 3600000, null], 'угол, ширина и обрезка из окна');
  eq(await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides.flatMap((s) => s.objs).find((o) => o.kind === 'pic' && o.rot === 30)?.w ?? null), 3600000, 'после записи и чтения');
});

await test('анимация по буквам и словам: каждая буква идёт своей очередью, настройка из ленты, запись и чтение', async () => {
  const p = await page();
  await p.evaluate(() => { window.ens.pres().slides[0].objs[0].text.paras = [{ runs: [{ text: 'раз два' }] }]; window.ens.goSlide(0); });
  const id = await p.evaluate(() => window.ens.pres().slides[0].objs[0].id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`, { position: { x: 5, y: 5 } });
  await p.evaluate(() => { window.ens.run('anim.set.1'); window.ens.run('anim.iterate', 'lt'); });
  eq(await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].steps[0].fx[0].iterate), { type: 'lt', gap: 0.1 }, 'после записи и чтения');
  const units = async () => {
    await p.evaluate(() => window.ens.run('anim.preview'));
    await p.waitForFunction(() => document.querySelector('.canvas .fx-unit')?.getAnimations().length, null, { timeout: 4000 });
    return p.$$eval('.canvas .fx-unit', (els) => els.map((e) => [e.textContent, Math.round(e.getAnimations()[0].effect.getTiming().delay)]));
  };
  eq(await units(), [['р', 0], ['а', 50], ['з', 100], ['д', 150], ['в', 200], ['а', 250]], 'по буквам');
  await p.evaluate(() => { window.ens.goSlide(0); window.ens.run('anim.iterate', 'wd'); });
  eq(await units(), [['раз', 0], ['два', 50]], 'по словам');
});

await test('системное «уменьшить движение» не заменяет эффекты автора (как в PowerPoint); своя настройка — заменяет', async () => {
  const p = await page();
  await p.emulateMedia({ reducedMotion: 'reduce' });
  const id = await p.evaluate(() => window.ens.pres().slides[0].objs[0].id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`, { position: { x: 5, y: 5 } });
  await p.evaluate(() => window.ens.run('anim.set.2')); // вылет
  const props = async () => {
    await p.evaluate(() => window.ens.run('anim.preview'));
    await p.waitForFunction(() => document.querySelector('.canvas .slide > .obj').getAnimations().length, null, { timeout: 4000 });
    return p.evaluate(() => document.querySelector('.canvas .slide > .obj').getAnimations()[0].effect.getKeyframes().some((k) => k.transform && k.transform !== 'none'));
  };
  eq(await props(), true, 'вылет остаётся вылетом');
  await p.evaluate(() => { localStorage.setItem('ens-slides.simpleMotion', '1'); window.ens.goSlide(0); });
  await p.waitForTimeout(100);
  eq(await props(), false, 'с настройкой программы — выцветание');
});

await test('точки пути движения: видны при открытой области, перетаскиваются, добавляются; отмена и запись', async () => {
  const p = await page();
  const id = await p.evaluate(() => window.ens.pres().slides[0].objs[0].id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`, { position: { x: 5, y: 5 } });
  await p.evaluate(async () => { const m = await import('/src/anim-edit.ts'); window.ens.run(`anim.set.${m.PRESETS.findIndex((x) => x.name === 'Линия вправо')}`); window.ens.run('anim.pane'); });
  const path = () => p.evaluate(() => window.ens.pres().slides[0].steps[0].fx[0].path);
  const was = await path();
  const end = p.locator('.path-edit [data-node="1:0"]');
  // Открытие области сужает холст: ждём, пока слайд перерисуется и точка встанет на место.
  await p.waitForFunction(async () => { const at = () => JSON.stringify(document.querySelector('.path-edit [data-node="1:0"]')?.getBoundingClientRect()); const was = at(); await new Promise((r) => setTimeout(r, 500)); return !!was && was === at(); });
  const b = await end.boundingBox();
  await p.mouse.move(b.x + 5, b.y + 5);
  await p.mouse.down();
  await p.mouse.move(b.x + 5, b.y + 65, { steps: 4 });
  await p.mouse.up();
  const moved = await path();
  ok(moved !== was && +moved.split(' ')[5] > 0.05, `узел сдвинут вниз: ${moved}`);
  const n = await p.locator('.path-edit .pe-node').count();
  await p.locator('.path-edit .pe-hit').first().dispatchEvent('dblclick', { clientX: b.x - 40, clientY: b.y + 80 });
  eq(await p.locator('.path-edit .pe-node').count(), n + 1, 'узел добавлен');
  eq(await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].steps[0].fx[0].path), await path(), 'путь после записи и чтения');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq(await path(), moved, 'отмена');
});

await test('звук анимации и перехода: выбор WAV, запись в PPTX и чтение обратно', async () => {
  const p = await page();
  const id = await p.evaluate(() => window.ens.pres().slides[0].objs[0].id);
  await p.click(`.canvas .slide > .obj[data-id="${id}"]`, { position: { x: 5, y: 5 } });
  await p.evaluate(() => { window.ens.run('anim.set.1'); window.ens.run('anim.pane'); });
  const wav = { name: 'zvon.wav', mimeType: 'audio/wav', buffer: Buffer.concat([Buffer.from('RIFF'), Buffer.from([36, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0]), Buffer.from('data'), Buffer.from([0, 0, 0, 0])]) };
  await p.selectOption('#animpane [data-k="fx.sound"]', 'file');
  await p.setInputFiles('#sound-input', wav);
  await p.waitForFunction(() => window.ens.pres().slides[0].steps?.[0].fx[0].sound);
  await p.click('#tabs >> text=Переходы');
  await p.evaluate(() => { window.ens.run('tr.set.fade'); window.ens.run('tr.sound', 'file'); });
  await p.setInputFiles('#sound-input', wav);
  await p.waitForFunction(() => window.ens.pres().slides[0].trSound);
  await p.evaluate(() => window.ens.run('tr.sound', 'loop'));
  const back = await p.evaluate(() => {
    const r = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres;
    const s = r.slides[0], f = s.steps[0].fx[0];
    return [s.trSound.name, s.trSound.loop, f.sound.name, f.sound.vol, r.media[s.trSound.media].slice(0, 22), r.media[f.sound.media].slice(0, 22), r.meta.lossy.filter((x) => x.includes('звук'))];
  });
  eq(back, ['zvon.wav', true, 'zvon.wav', 0.8, 'data:audio/wav;base64,', 'data:audio/wav;base64,', []], 'звуки на месте, без предупреждений');
  const again = await p.evaluate(() => { const one = window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres; const two = window.ens.importPptx(window.ens.exportPptx(one), 'x').pres; return two.slides[0].steps[0].fx[0].sound?.name; });
  eq(again, 'zvon.wav', 'повторная запись файла из PowerPoint-разметки');
});

await test('цветовые эффекты выделения: цвет заливки и шрифта, затемнение; выбор цвета, показ, запись и чтение', async () => {
  const p = await page();
  await p.evaluate(() => { const pr = window.ens.pres(); pr.slides[0].objs = [{ id: 81, kind: 'shape', geom: 'rect', x: 900000, y: 900000, w: 4000000, h: 2000000, fill: '#4472C4', line: null, text: { paras: [{ runs: [{ text: 'цвет', color: '#FFFFFF' }] }] } }]; window.ens.goSlide(0); });
  await p.click('.canvas .slide > .obj[data-id="81"]', { position: { x: 5, y: 5 } });
  const pick = (title) => p.evaluate(async (title) => { const m = await import('/src/anim-edit.ts'); window.ens.run(`anim.add.${m.PRESETS.findIndex((x) => x.name === title)}`); }, title);
  await pick('Цвет заливки');
  await p.evaluate(() => window.ens.run('anim.color', '#00ff00'));
  await pick('Цвет шрифта');
  await pick('Затемнение');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].steps.flatMap((s) => s.fx).map((f) => [f.preset, f.color ?? null]));
  eq(back, [[1, '#00FF00'], [3, '#C00000'], [24, null]], 'после записи и чтения');
  await p.evaluate(() => window.ens.run('anim.preview'));
  await p.waitForFunction(() => document.querySelector('.canvas .slide > .obj svg.shape path')?.getAnimations().length, null, { timeout: 6000 });
  ok(await p.$eval('.canvas .slide > .obj svg.shape path', (e) => e.getAnimations()[0].effect.getKeyframes().at(-1).fill === 'rgb(0, 255, 0)'), 'заливка переходит в выбранный цвет');
});

await test('SmartArt, видео, вложенный объект и стиль таблицы сохраняются при записи; объект можно передвинуть', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'keep.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides[0].objs.some((o) => o.note === 'Рисунок SmartArt'));
  const r = await p.evaluate(async () => {
    const { unzipSync, strFromU8 } = await import('/node_modules/.vite/deps/fflate.js').catch(() => import('/node_modules/fflate/esm/browser.js'));
    const pr = window.ens.pres();
    pr.slides[0].objs.find((o) => o.note === 'Рисунок SmartArt').x = 100000;
    const bytes = window.ens.exportPptx(window.ens.importPptx(window.ens.exportPptx(pr), 'x').pres);
    const files = unzipSync(bytes);
    const slide = strFromU8(files['ppt/slides/slide1.xml']);
    const rels = strFromU8(files['ppt/slides/_rels/slide1.xml.rels']);
    const types = strFromU8(files['[Content_Types].xml']);
    const relDoc = new DOMParser().parseFromString(rels, 'application/xml');
    const ids = [...relDoc.getElementsByTagName('Relationship')].map((e) => e.getAttribute('Id'));
    const refs = [...slide.matchAll(/r:(?:id|embed|link|dm|lo|qs|cs)="([^"]+)"/g)].map((m) => m[1]);
    const targets = [...relDoc.getElementsByTagName('Relationship')].filter((e) => !e.getAttribute('TargetMode')).map((e) => e.getAttribute('Target').replace(/^\//, '').replace(/^\.\.\//, 'ppt/'));
    const data = strFromU8(files['ppt/diagrams/data1.xml']);
    return {
      dangling: refs.filter((x) => !ids.includes(x)), missing: targets.filter((t) => !files[t]),
      parts: ['data1', 'layout1', 'quickStyle1', 'colors1', 'drawing1'].filter((n) => files[`ppt/diagrams/${n}.xml`] && types.includes(`/ppt/diagrams/${n}.xml`)).length,
      drawingLinked: ids.includes(/relId="([^"]+)"/.exec(data)[1]),
      video: slide.includes('videoFile') && Object.keys(files).some((f) => /keep_.*\.mp4$/.test(f)),
      ole: slide.includes('Excel.Sheet.12') && Object.keys(files).some((f) => f.startsWith('ppt/embeddings/keep_')),
      moved: slide.includes('x="100000"'), style: slide.includes('tableStyleId>{'),
    };
  });
  eq(r, { dangling: [], missing: [], parts: 5, drawingLinked: true, video: true, ole: true, moved: true, style: true }, 'части и ссылки на месте');
});

await test('«Формат фигуры»: заливка с прозрачностью и градиент, контур, стрелки, тень; отмена, запись и чтение', async () => {
  const p = await page();
  await p.evaluate(() => { const pr = window.ens.pres(); pr.slides[0].objs = [
    { id: 71, kind: 'shape', geom: 'rect', x: 900000, y: 900000, w: 3000000, h: 2000000, fill: '#4472C4', line: null },
    { id: 72, kind: 'shape', geom: 'line', x: 900000, y: 4000000, w: 3000000, h: 0, line: { color: '#000000', width: 25400 } }]; window.ens.goSlide(0); });
  await p.click('.canvas .slide > .obj[data-id="71"]');
  await p.evaluate(() => window.ens.run('format.shape'));
  const set = async (k, v) => { const el = p.locator(`#shapepane [data-k="${k}"]`); if (await el.evaluate((e) => e.tagName === 'SELECT')) await el.selectOption(v); else { await el.fill(v); if (await el.getAttribute('type') === 'number') await el.press('Enter'); } };
  const obj = (id) => p.evaluate((id) => window.ens.pres().slides[0].objs.find((o) => o.id === id), id);
  await set('fill.color', '#ff0000');
  await set('fill.clear', '50');
  eq((await obj(71)).fill, '#FF000080', 'цвет и прозрачность');
  await set('line', 'solid');
  await set('line.width', '3');
  await set('line.dash', 'dash');
  await p.check('#shapepane [data-k="shadow"]');
  await set('shadow.dist', '10');
  const a = await obj(71);
  eq([a.line.width, a.line.dash, a.shadow, a.shdw.dist], [38100, 'dash', true, 127000], 'контур и тень');
  ok(await p.$eval('.canvas .slide > .obj[data-id="71"]', (e) => e.style.filter.includes('drop-shadow')), 'тень видна');
  await p.evaluate(() => window.ens.run('edit.undo'));
  eq((await obj(71)).shdw.dist, 38100, 'отмена одного поля');
  await p.click('.canvas .slide > .obj[data-id="71"]');
  await set('fill', 'grad');
  await set('grad.to', '#00ff00');
  const lb = await p.locator('.canvas .slide > .obj[data-id="72"] svg.shape').boundingBox();
  await p.mouse.click(lb.x + lb.width / 2, lb.y);
  await set('tail.t', 'triangle');
  await set('tail.size', 'lg');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs);
  const [r, l] = back;
  eq(r.fill.stops.map((s) => s.color), ['#FF000080', '#00FF00'], 'градиент после записи');
  eq([r.line.width, r.line.dash, r.shadow, r.shdw.dist, r.shdw.color], [38100, 'dash', true, 38100, '#00000066'], 'контур и тень после записи');
  eq(l.line.tail, { t: 'triangle', w: 'lg', l: 'lg' }, 'стрелка после записи');
});

await test('направляющие и примагничивание, выравнивание, равные отступы и размеры', async () => {
  const p = await page();
  await p.evaluate(() => { const pr = window.ens.pres(); pr.slides[0].objs = [1, 2, 3].map((i) => ({ id: 50 + i, kind: 'shape', geom: 'rect', x: [1000000, 4000000, 9000000][i - 1], y: [1000000, 3000000, 4500000][i - 1], w: i === 2 ? 1500000 : 1000000, h: 800000, fill: '#4472C4', line: null })); window.ens.goSlide(0); });
  const objs = () => p.evaluate(() => window.ens.pres().slides[0].objs.map((o) => [o.x, o.y, o.w]));
  const k = await p.$eval('.canvas .slide', (e) => e.getBoundingClientRect().width / window.ens.pres().w);
  const b = await p.locator('.canvas .slide > .obj[data-id="52"]').boundingBox();
  await p.mouse.move(b.x + 20, b.y + 20);
  await p.mouse.down();
  // Почти к верхнему краю первого объекта: не хватает 3 px.
  await p.mouse.move(b.x + 20, b.y + 20 - (3000000 - 1000000) * k + 3, { steps: 6 });
  ok(await p.locator('.canvas .smart-guide').count() > 0, 'направляющая показана');
  await p.mouse.up();
  eq((await objs())[1][1], 1000000, 'примагнитилось к верхнему краю соседа');
  eq(await p.locator('.canvas .smart-guide').count(), 0, 'после отпускания линий нет');
  await p.evaluate(() => window.ens.run('arrange.align.center'));
  eq((await objs())[1][0], (12192000 - 1500000) / 2, 'один объект — по центру слайда');
  await p.keyboard.press('Control+KeyA');
  await p.evaluate(() => { window.ens.run('arrange.align.bottom'); window.ens.run('arrange.distributeX'); window.ens.run('arrange.sameW'); });
  const o = await objs();
  eq(new Set(o.map((x) => x[1])).size, 1, 'по нижнему краю');
  eq(new Set(o.map((x) => x[2])).size, 1, 'одинаковая ширина');
});

await test('маркеры мышью: поворот, размер повёрнутого, регулировка формы, концы линии, столбец таблицы; запись регулировок', async () => {
  const p = await page();
  await p.evaluate(() => { const pr = window.ens.pres(); pr.slides[0].objs = [
    { id: 61, kind: 'shape', geom: 'roundRect', x: 2000000, y: 2000000, w: 3000000, h: 1500000, fill: '#4472C4', line: null },
    { id: 62, kind: 'shape', geom: 'line', x: 7000000, y: 1500000, w: 2000000, h: 1000000, line: { color: '#000000', width: 25400 } },
    { id: 63, kind: 'table', x: 2000000, y: 4500000, w: 4000000, h: 740000, table: { cols: [2000000, 2000000], rows: [{ h: 370000, cells: [{ text: { paras: [{ runs: [] }] } }, { text: { paras: [{ runs: [] }] } }] }, { h: 370000, cells: [{ text: { paras: [{ runs: [] }] } }, { text: { paras: [{ runs: [] }] } }] }] } }]; window.ens.goSlide(0); });
  const obj = (id) => p.evaluate((id) => window.ens.pres().slides[0].objs.find((o) => o.id === id), id);
  const drag = async (h, dx, dy, shift) => {
    const b = await p.locator(`.canvas .handle[data-h="${h}"]`).boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / (h.startsWith('col') ? 4 : 2);
    if (shift) await p.keyboard.down('Shift');
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 6 }); await p.mouse.up();
    if (shift) await p.keyboard.up('Shift');
  };
  await p.click('.canvas .slide > .obj[data-id="61"]');
  await drag('adj:adj', 25, 0);
  ok((await obj(61)).adj.adj > 16667, 'скругление увеличено');
  const c = await p.locator('.canvas .slide > .obj[data-id="61"]').boundingBox();
  const r = await p.locator('.canvas .handle[data-h="rot"]').boundingBox();
  await drag('rot', c.x + c.width + 80 - (r.x + r.width / 2), c.y + c.height / 2 - (r.y + r.height / 2), true);
  eq((await obj(61)).rot, 90, 'поворот на 90°');
  const was = await obj(61);
  await drag('e', 0, 40);
  const now = await obj(61);
  ok(now.w > was.w && now.h === was.h && Math.abs((now.x + now.w / 2) - (was.x + was.w / 2)) < 10000, `тянем вниз повёрнутый: растёт ширина ${was.w} → ${now.w}`);
  const line = await p.locator('.canvas .slide > .obj[data-id="62"] svg.shape').boundingBox();
  await p.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  eq(await p.locator('.canvas .handle').count(), 2, 'у линии два маркера на концах');
  await drag('p0', 0, 120);
  const l = await obj(62);
  ok(l.flipV === true && l.x === 7000000, 'начало линии ушло ниже конца');
  await p.click('.canvas .slide > .obj[data-id="63"]', { position: { x: 20, y: 8 } });
  await drag('col:0', 30, 0);
  const t = await obj(63);
  ok(t.table.cols[0] > 2000000 && t.table.cols[0] + t.table.cols[1] === 4000000 && t.w === 4000000, 'граница столбцов сдвинута');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs);
  eq([back[0].adj, back[0].rot, back[1].flipV], [(await obj(61)).adj, 90, true], 'после записи и чтения');
});

await test('значок окна: страница даёт favicon (Chromium на РЕД ОС 7 берёт из него значок на панели задач)', async () => {
  const p = await page();
  const got = await p.evaluate(async () => { const l = document.querySelector('link[rel="icon"]'); if (!l) return null; const r = await fetch(l.href); return [r.ok, r.headers.get('content-type')]; });
  eq(got, [true, 'image/png'], 'значок отдаётся');
});

await test('версия: один номер в package.json, tauri.conf.json и Cargo.toml', async () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const conf = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  eq(conf.version, '../package.json', 'tauri.conf.json берёт версию из package.json');
  const cargo = /\nversion = "([^"]+)"/.exec(readFileSync(join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))?.[1];
  eq(cargo, pkg, 'Cargo.toml');
});

// ---------- ODP ----------

const odp = (n) => readFileSync(join(here, 'fixtures', `${n}.odp`)).toString('base64');
const openOdp = (p, n) => p.evaluate(([data, n]) => window.ens.openBytes(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), `${n}.odp`), [odp(n), n]);
const allText = (pr) => pr.slides.map((s) => { const out = []; const walk = (o) => { if (o.text) out.push(o.text.paras.map((q) => q.runs.map((r) => r.text).join('')).join('/')); o.table?.rows.forEach((r) => r.cells.forEach(walk)); o.children?.forEach(walk); }; s.objs.forEach(walk); return out.join('|'); });

await test('ODP: открытие, предупреждение, заметки, таблица, диаграммы, группа; круг через .pptx без потери текста', async () => {
  const p = await page();
  await openOdp(p, 'ens-slides-demo');
  const a = await pres(p);
  eq([a.slides.length, a.meta.source, a.w, a.h], [11, 'odp', 12192120, 6858000], 'слайды и размер');
  const kinds = (i) => a.slides[i].objs.map((o) => o.kind);
  ok(kinds(3).includes('group') && kinds(4).filter((k) => k === 'pic').length === 3, 'группа и рисунки');
  eq(kinds(6).filter((k) => k === 'chart').length, 3, 'диаграммы');
  const t = a.slides[5].objs.find((o) => o.kind === 'table').table;
  ok(t.cols.length === 5 && t.rows[0].cells[0].fill && t.rows[0].cells[0].text.paras[0].runs[0].text === 'Подразделение', 'таблица с заливкой шапки');
  ok(a.slides[0].notes.startsWith('Слайд 1.'), 'заметки');
  eq(a.slides[2].objs[1].text.paras.map((q) => q.level ?? 0), [0, 1, 2, 1, 0], 'уровни списка');
  ok(a.meta.lossy.includes('анимации объектов'), `непереносимое названо: ${a.meta.lossy}`);
  const notice = await p.textContent('body');
  ok(notice.includes('OpenDocument') && notice.includes('анимации объектов') && notice.includes('новый файл .pptx'), 'предупреждение на экране');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.ens.run('file.save'))]);
  eq(dl.suggestedFilename(), 'ens-slides-demo (ENS-Slides).pptx', 'сохраняется новый .pptx');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres())).pres);
  eq(allText(back), allText(a), 'тексты после .pptx');
});

await test('ODP: линии, свободные контуры, переходы и анимации — неподдерживаемое названо; чужой файл не открывается', async () => {
  const p = await page();
  const read = (n) => p.evaluate(([data]) => window.ens.importOdp(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))).pres, [odp(n)]);
  eq((await read('lines')).slides[0].objs.filter((o) => o.geom === 'line').length, 5, 'линии');
  const c = await read('custgeom');
  ok(c.slides[0].objs.filter((o) => o.custom).length === 3 && c.meta.lossy.some((x) => x.includes('прямоугольниками')), 'контуры и предупреждение о дуге');
  ok((await read('transitions')).meta.lossy.some((x) => x.includes('переходы')), 'переходы');
  ok((await read('anim')).meta.lossy.includes('анимации объектов'), 'анимации');
  const err = await p.evaluate(() => { try { window.ens.importOdp(new Uint8Array([1, 2, 3])); return ''; } catch (e) { return e.message; } });
  ok(err.includes('OpenDocument'), 'понятная ошибка');
});

// ---------- PPT (PowerPoint 97–2003) ----------

const ppt = (n) => readFileSync(join(here, 'fixtures', `${n}.ppt`)).toString('base64');

await test('PPT: открытие, предупреждение, текст, списки, таблица, рисунки, переходы, заметки; круг через .pptx', async () => {
  const p = await page();
  await p.evaluate(([data]) => window.ens.openBytes(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), 'демо.ppt'), [ppt('ens-slides-demo')]);
  const a = await pres(p);
  eq([a.slides.length, a.meta.source, a.w, a.h], [11, 'ppt', 12192000, 6858000], 'слайды и размер');
  eq([a.slides[0].transition, a.slides[1].transition], ['fade', 'push'], 'переходы');
  ok(a.slides[0].notes.startsWith('Слайд 1.'), 'заметки');
  eq(a.slides[2].objs[1].text.paras.map((q) => q.level ?? 0), [0, 1, 2, 1, 0], 'уровни списка');
  ok(a.slides[1].objs[1].text.paras[0].runs.some((r) => r.b), 'полужирный');
  eq(a.slides[4].objs.filter((o) => o.kind === 'pic').length, 3, 'рисунки');
  const t = a.slides[5].objs.find((o) => o.kind === 'table').table;
  ok(t.cols.length === 5 && t.rows.length === 6 && t.rows[1].cells[4].rowSpan === 3 && t.rows[0].cells[0].fill, 'таблица с объединением');
  ok(a.meta.lossy.includes('анимации объектов') && a.meta.lossy.some((x) => x.startsWith('вложенные объекты')), `непереносимое названо: ${a.meta.lossy}`);
  ok((await p.textContent('body')).includes('PowerPoint 97–2003'), 'предупреждение на экране');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.ens.run('file.save'))]);
  eq(dl.suggestedFilename(), 'демо (ENS-Slides).pptx', 'сохраняется новый .pptx');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres())).pres);
  eq(allText(back), allText(a), 'тексты после .pptx');
});

await test('PPT: линии, номера стандартных фигур, повреждённые файлы', async () => {
  const p = await page();
  const r = await p.evaluate(([data]) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const read = (b) => { try { return window.ens.importPpt(b).pres; } catch (e) { return e.message; } };
    const plain = read(bytes).slides[0].objs;
    // PowerPoint пишет стандартные фигуры номером вида (LibreOffice — контуром): подменяем прямоугольник эллипсом.
    const view = new DataView(bytes.buffer);
    for (let i = 0; i + 8 < bytes.length; i++) if (view.getUint16(i, true) === 0x12 && view.getUint16(i + 2, true) === 0xf00a && view.getUint32(i + 4, true) === 8) view.setUint16(i, 0x32, true);
    return { lines: plain.filter((o) => o.geom === 'straightConnector1').length, ellipses: read(bytes).slides[0].objs.filter((o) => o.geom === 'ellipse').length, cut: typeof read(bytes.subarray(0, 4000)), junk: read(new Uint8Array([1, 2, 3])) };
  }, [ppt('lines')]);
  eq(r.lines, 5, 'линии');
  ok(r.ellipses > 0, 'номер вида → фигура');
  ok(r.cut === 'string' && r.junk.includes('.ppt'), `понятные ошибки: ${r.junk}`);
});

await test('SmartArt: готовый рисунок показывается и растягивается с рамкой; фигуры не выбираются; в файле остаётся как был', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'smartart.pptx'));
  await p.waitForFunction(() => window.ens.pres().slides[0].objs.some((o) => o.preview));
  const get = () => p.evaluate(() => window.ens.pres().slides[0].objs.find((o) => o.preview));
  const o = await get();
  eq(o.preview.objs.filter((c) => c.text).map((c) => c.text.paras[0].runs[0].text), ['Идея', 'План', 'Итог'], 'подписи');
  eq(o.preview.objs.filter((c) => c.kind === 'shape').map((c) => c.geom), ['homePlate', 'chevron', 'ellipse'], 'фигуры');
  eq(o.preview.objs.find((c) => c.text).text.defColor, '#FFFFFF', 'цвет подписей из стиля фигуры');
  const el = p.locator(`.canvas .slide > .obj[data-id="${o.id}"]`);
  ok((await el.textContent()).includes('План') && !(await el.textContent()).includes('SmartArt'), 'рисунок вместо рамки');
  const inner = el.locator('.preview svg.shape').first();
  // Холст перерисовывается после открытия (плашка предупреждения меняет размер, догружаются шрифты): на медленной машине
  // замер попадает на снятый со страницы узел (null). Ждём, пока два замера подряд совпадут.
  const settled = async () => {
    let last = '';
    for (let i = 0; i < 100; i++) {
      const b = await inner.boundingBox();
      if (b && JSON.stringify(b) === last) return b;
      last = JSON.stringify(b);
      await p.waitForTimeout(100);
    }
    throw new Error('фигура на холсте не появилась');
  };
  const before = await settled();
  await p.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
  eq(await p.evaluate(() => window.ens.sel()), [o.id], 'щелчок выбирает всю схему');
  await p.evaluate((id) => { window.ens.pres().slides[0].objs.find((x) => x.id === id).w *= 1.5; window.ens.goSlide(0); }, o.id);
  ok(Math.abs((await settled()).width / before.width - 1.5) < 0.05, 'растягивается вместе с рамкой');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs.find((x) => x.preview));
  eq([back.w, back.preview.objs.length], [(await get()).w, o.preview.objs.length], 'после записи и чтения');
});

await test('таблица: рамка по фактической высоте; маркеры меняют саму таблицу; высоты уходят в .pptx', async () => {
  const p = await page();
  await p.evaluate(() => {
    const cell = (text) => ({ text: { paras: [{ runs: text ? [{ text }] : [] }], defSize: 18 } });
    const long = 'Длинный текст ячейки, который не помещается в одну строку и переносится';
    window.ens.pres().slides[0].objs = [{ id: 81, kind: 'table', x: 900000, y: 900000, w: 4000000, h: 1110000, table: { cols: [2000000, 2000000], rows: [{ h: 370000, cells: [cell('Шапка'), cell('')] }, { h: 370000, cells: [cell(long), cell('1')] }, { h: 370000, cells: [cell('Итого'), cell('2')] }] } }];
    window.ens.goSlide(0);
  });
  const obj = () => p.evaluate(() => window.ens.pres().slides[0].objs[0]);
  const same = async (what) => {
    const o = await obj();
    eq(o.h, o.table.rows.reduce((a, r) => a + r.h, 0), `${what}: рамка = сумма строк`);
    eq(o.w, o.table.cols.reduce((a, w) => a + w, 0), `${what}: рамка = сумма столбцов`);
    const frame = await p.locator('.canvas .sel-box').boundingBox(), tbl = await p.locator('.canvas .slide > .obj[data-id="81"] table').boundingBox();
    ok(Math.abs(frame.height - tbl.height) <= 2 && Math.abs(frame.width - tbl.width) <= 2, `${what}: рамка ${Math.round(frame.width)}×${Math.round(frame.height)}, таблица ${Math.round(tbl.width)}×${Math.round(tbl.height)}`);
  };
  await p.click('.canvas .slide > .obj[data-id="81"]', { position: { x: 10, y: 10 } });
  await same('после открытия');
  const first = await obj();
  ok(first.table.rows[1].h > 370000 && first.table.rows[0].h === 370000, 'выросла только строка с длинным текстом');
  const drag = async (h, dx, dy) => { const b = await p.locator(`.canvas .handle[data-h="${h}"]`).boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up(); };
  await drag('se', 200, 150);
  await same('растянули');
  const big = await obj();
  ok(big.w > first.w && big.h > first.h && big.table.rows[0].h > 370000 && big.table.cols[0] > 2000000, 'строки и столбцы растянуты');
  await drag('s', 0, -600);
  await same('сжали до текста');
  ok((await obj()).h < big.h, 'стала ниже');
  const back = await p.evaluate(() => window.ens.importPptx(window.ens.exportPptx(window.ens.pres()), 'x').pres.slides[0].objs[0]);
  const now = await obj();
  eq([back.h, back.table.rows.map((r) => r.h), back.table.cols], [now.h, now.table.rows.map((r) => r.h), now.table.cols], 'после записи и чтения');
});

await test('стили таблиц: встроенный и свой стиль, цвета темы, свои границы ячеек; при записи ничего не теряется', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
    const cell = (t, extra = {}) => ({ text: { paras: [{ runs: [{ text: t }] }], defSize: 18 }, ...extra });
    const table = (styleId, extra = {}) => ({ styleId, firstRow: true, bandRow: true, lastRow: true, cols: [2000000, 2000000], rows: [0, 1, 2, 3].map((i) => ({ h: 370000, cells: [cell(`a${i}`), cell(`b${i}`)] })), ...extra });
    const own = '{11111111-2222-3333-4444-555555555555}';
    const pr = window.ens.pres();
    pr.themeColors = { dk1: '#000000', lt1: '#FFFFFF', accent1: '#AA0000' };
    pr.tableStyles = `<?xml version="1.0"?><a:tblStyleLst xmlns:a="${A}" def="${own}"><a:tblStyle styleId="${own}" styleName="Свой"><a:wholeTbl><a:tcStyle><a:tcBdr/><a:fill><a:solidFill><a:srgbClr val="FFEEDD"/></a:solidFill></a:fill></a:tcStyle></a:wholeTbl><a:firstRow><a:tcTxStyle b="on"><a:srgbClr val="00FF00"/></a:tcTxStyle><a:tcStyle><a:tcBdr/><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:firstRow></a:tblStyle></a:tblStyleLst>`;
    const builtin = table('{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}');
    builtin.rows[1].cells[0].tcXml = `<a:lnL xmlns:a="${A}" w="38100"><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:lnL>`;
    builtin.rows[1].cells[0].borders = { l: { c: '#0000FF', w: 38100 } };
    pr.slides[0].objs = [{ id: 91, kind: 'table', x: 500000, y: 500000, w: 4000000, h: 1480000, table: builtin }, { id: 92, kind: 'table', x: 6000000, y: 500000, w: 4000000, h: 1480000, table: table(own) }];
    const back = window.ens.importPptx(window.ens.exportPptx(pr), 'x').pres;
    window.ens.load(back, 'x.pptx');
    const t = back.slides[0].objs.map((o) => o.table);
    return { lossy: back.meta.lossy, ids: t.map((x) => x.styleId), border: t[0].rows[1].cells[0].borders?.l, xml: /lnL[^>]*w="38100"/.test(t[0].rows[1].cells[0].tcXml ?? ''), accent: back.themeColors.accent1, fills: t.map((x) => x.rows.map((row) => row.cells.map((c) => c.fill ?? null))).flat(2).filter(Boolean).length };
  });
  eq(r, { lossy: [], ids: ['{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}', '{11111111-2222-3333-4444-555555555555}'], border: { c: '#0000FF', w: 38100 }, xml: true, accent: '#AA0000', fills: 0 }, 'стиль не превращается в свои заливки и не теряется');
  const look = (id, row) => p.evaluate(([id, row]) => { const td = document.querySelectorAll(`.canvas .slide > .obj[data-id="${id}"] tr`)[row].children[0]; const s = getComputedStyle(td); return [s.backgroundColor, getComputedStyle(td.querySelector('span')).color, s.boxShadow.includes('rgb(0, 0, 255)')]; }, [id, row]);
  eq(await look(91, 0), ['rgb(170, 0, 0)', 'rgb(255, 255, 255)', false], 'заголовок встроенного стиля цветом темы файла');
  eq((await look(91, 1))[2], true, 'своя граница ячейки видна');
  eq(await look(92, 0), ['rgb(170, 0, 0)', 'rgb(0, 255, 0)', false], 'заголовок своего стиля');
  eq((await look(92, 1))[0], 'rgb(255, 238, 221)', 'тело своего стиля');
});

await browser.close();
server.kill();
console.log(failed ? `\nПровалено: ${failed}` : '\nВсе проверки пройдены');
process.exit(failed ? 1 : 0);
