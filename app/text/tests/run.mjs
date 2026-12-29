// Проверка ENS-Text в Chromium (Playwright): ввод, форматирование, списки, таблицы, изображения,
// docx туда и обратно, восстановление, поиск. Запуск: npm test (Playwright должен быть доступен).
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const PORT = 5175;
// Явно 127.0.0.1: версию для РЕД ОС 7 открывает именно этот адрес (на CI «localhost» у Vite — только IPv6 ::1).
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
  server.on('exit', () => rej(new Error('vite не запустился')));
  setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
});

// ENS_CHROMIUM=путь — гонять на другом Chromium (например, 128, как на РЕД ОС 7).
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
if (process.env.ENS_CHROMIUM) console.log(`Chromium ${browser.version()}`);
let failed = 0;
const errors = [];
async function page(url = `http://localhost:${PORT}/`) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(url);
  await p.waitForSelector('.ProseMirror');
  await p.waitForFunction(() => window.ens);
  return p;
}
const json = (p) => p.evaluate(() => window.ens.view.state.doc.toJSON());
const text = (p) => p.evaluate(() => window.ens.view.state.doc.textBetween(0, window.ens.view.state.doc.content.size, '|'));
function eq(a, b, what) {
  const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
  if (x === y) return;
  const i = [...x].findIndex((c, k) => c !== y[k]);
  const cut = (s) => s.slice(Math.max(0, i - 80), i + 120);
  throw new Error(`${what}: расхождение в позиции ${i}: ожидалось …${cut(y)}…, получено …${cut(x)}…`);
}
function ok(c, what) {
  if (!c) throw new Error(what);
}
async function test(name, f) {
  // ONLY=подстрока — запустить только подходящие тесты (для отладки).
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  try {
    await f();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${e.message}`);
  } finally {
    // Не копим вкладки между тестами: это важно в среде с ограниченной памятью.
    await Promise.all(browser.contexts().map((ctx) => ctx.close()));
  }
}
const fixture = (n) => [...readFileSync(join(here, 'fixtures', n))];

console.log('ENS-Text');

await test('ввод по-русски, Enter, отмена и повтор', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Привет, мир!');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Второй');
  eq(await text(p), 'Привет, мир!|Второй', 'текст');
  await p.keyboard.press('Control+KeyZ');
  await p.keyboard.press('Control+KeyZ');
  ok((await text(p)).length < 12, 'отмена');
  await p.keyboard.press('Control+KeyY');
  ok((await text(p)).includes('Привет'), 'повтор');
  await p.context().close();
});

await test('полужирный, курсив, шрифт и размер, выравнивание', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Текст');
  await p.keyboard.press('Control+KeyA');
  await p.keyboard.press('Control+KeyB');
  await p.keyboard.press('Control+KeyI');
  await p.selectOption('select[data-command="format.fontName"]', 'Arial');
  await p.selectOption('select[data-command="format.fontSize"]', '20');
  await p.keyboard.press('Control+KeyE');
  const d = await json(p);
  const para = d.content[0];
  eq(para.attrs.align, 'center', 'выравнивание');
  eq(para.content[0].marks.map((m) => m.type).sort(), ['em', 'strong', 'textStyle'], 'знаки');
  const ts = para.content[0].marks.find((m) => m.type === 'textStyle').attrs;
  eq([ts.font, ts.size], ['Arial', 20], 'шрифт');
  await p.context().close();
});

await test('заголовок: Enter в конце даёт обычный абзац', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.selectOption('select[data-command="para.style"]', '1');
  await p.keyboard.type('Глава');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Текст');
  const d = await json(p);
  eq([d.content[0].type, d.content[0].attrs.level, d.content[1].type], ['heading', 1, 'paragraph'], 'типы');
  await p.context().close();
});

await test('списки: создать, Enter, Tab вкладывает, пустой пункт выходит', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.click('.btn[data-command="list.bullet"]');
  await p.keyboard.type('Один');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Два');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await p.keyboard.type('После');
  const d = await json(p);
  eq(d.content[0].type, 'bullet_list', 'список');
  ok(d.content[0].content.some((li) => li.content.some((c) => c.type === 'bullet_list')), 'вложенный список');
  eq(d.content[d.content.length - 1].type, 'paragraph', 'выход из списка');
  ok((await text(p)).endsWith('После'), 'текст после списка');
  await p.context().close();
});

await test('таблица: вставка, Tab между ячейками', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.click('.tab:has-text("Вставка")');
  await p.click('.ribbon-menu-btn[title="Таблица"]');
  await p.click('.ribbon-menu-item[data-command="insert.table"]');
  await p.fill('#dialog input[type=number] >> nth=0', '2');
  await p.fill('#dialog input[type=number] >> nth=1', '2');
  await p.click('#dialog button.primary');
  await p.keyboard.type('А');
  await p.keyboard.press('Tab');
  await p.keyboard.type('Б');
  await p.keyboard.press('Tab');
  await p.keyboard.type('В');
  const d = await json(p);
  const table = d.content.find((n) => n.type === 'table');
  ok(table, 'таблица есть');
  eq(table.content.length, 2, 'строк');
  eq(table.content[0].content.length, 2, 'столбцов');
  ok(JSON.stringify(table.content[1]).includes('"В"'), 'текст в третьей ячейке (вторая строка)');
  await p.context().close();
});

await test('изображение: вставка из файла', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await p.setInputFiles('#image-input', { name: 'точка.png', mimeType: 'image/png', buffer: png });
  await p.waitForFunction(() => JSON.stringify(window.ens.view.state.doc.toJSON()).includes('"image"'));
  ok(JSON.stringify(await json(p)).includes('data:image/png;base64'), 'данные картинки');
  const fl = await p.evaluate(() => { let f = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') f = n.attrs.float; }); return f && [f.mode, f.vRel]; });
  eq(fl, ['front', 'paragraph'], 'рисунок из файла плавающий «перед текстом», от абзаца');
  await p.context().close();
});

await test('docx: образец открывается; сохранение и повторное открытие дают тот же документ', async () => {
  const p = await page();
  const res = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    E.loadDoc(a.doc, a.meta, 'sample');
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'sample');
    const b = E.importDocx(bytes);
    return { a: a.doc.toJSON(), b: b.doc.toJSON(), pa: a.meta.page, pb: b.meta.page, lossy: a.meta.lossy };
  }, fixture('sample.docx'));
  eq(res.b, res.a, 'документ после круга');
  eq(res.pb, res.pa, 'страница после круга');
  eq(res.lossy, [], 'потерь нет');
  const s = JSON.stringify(res.a);
  for (const need of ['"heading"', '"strong"', '"em"', '"underline"', '"textStyle"', '"bullet_list"', '"ordered_list"', '"table"', '"colspan":2', '"rowspan":2', '"image"', '"link"', '"pageBreakBefore":true']) {
    ok(s.includes(need), `в документе нет ${need}`);
  }
  await p.context().close();
});

await test('docx: колонтитулы и поля номера страницы читаются и пишутся, особый колонтитул первой страницы', async () => {
  const p = await page();
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'x'));
    return { hf: a.meta.hf, back: b.meta.hf, lossy: a.meta.lossy };
  }, fixture('header.docx'));
  eq(r.lossy, [], 'потерь нет');
  const s = JSON.stringify(r.hf);
  ok(s.includes('Колонтитул документа') && s.includes('Титульный лист'), 'тексты колонтитулов');
  ok(s.includes('"kind":"page"') && s.includes('"kind":"pages"'), 'поля номера и числа страниц');
  eq(r.hf.differentFirst, true, 'особый колонтитул первой страницы');
  eq(r.back, r.hf, 'колонтитулы после круга docx');
  await p.context().close();
});

await test('docx: сноски не переносятся — программа предупреждает', async () => {
  const p = await page();
  const lossy = await p.evaluate((arr) => window.ens.importDocx(new Uint8Array(arr)).meta.lossy, fixture('lossy.docx'));
  ok(lossy.some((x) => x.includes('сноски')), `lossy: ${JSON.stringify(lossy)}`);
  await p.context().close();
});

await test('открытие через окно «Открыть»; не-docx — понятная ошибка, документ цел', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'lossy.docx'));
  await p.waitForSelector('#notice:not([hidden])');
  ok((await p.textContent('#notice')).includes('сноски'), 'уведомление о потерях');
  ok((await text(p)).includes('Текст со сноской'), 'текст открыт');
  // Пустой файл — понятная ошибка, прежний документ цел.
  await p.setInputFiles('#file-input', { name: 'письмо.docx', mimeType: 'application/octet-stream', buffer: Buffer.alloc(0) });
  await p.waitForSelector('#dialog:not([hidden])');
  ok((await p.textContent('#dialog')).includes('Не удалось открыть файл') && (await p.textContent('#dialog')).includes('пустой'), 'сообщение об ошибке: файл пустой');
  ok((await text(p)).includes('Текст со сноской'), 'прежний документ не тронут');
  await p.click('#dialog button.primary');
  // Текст под видом docx (расширение не совпадает с содержимым): открывается как простой текст, а не отказом.
  await p.setInputFiles('#file-input', { name: 'письмо.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('это не zip, а просто текст письма') });
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('просто текст письма'));
  await p.context().close();
});

await test('шрифты: нет в системе — предупреждение «показан шрифтом…», вложенные Open Sans и аналоги не предупреждают', async () => {
  const p = await page();
  const bytes = await p.evaluate(() => {
    const { schema: s, exportDocx, getMeta } = window.ens;
    const run = (text, font) => s.text(text, [s.marks.textStyle.create({ font })]);
    const doc = s.node('doc', null, [s.node('paragraph', null, [run('Нет шрифта. ', 'ENS Шрифт Которого Нет'), run('Open Sans. ', 'Open Sans'), run('Calibri.', 'Calibri')])]);
    return [...exportDocx(doc, getMeta(), 'шрифты')];
  });
  await p.setInputFiles('#file-input', { name: 'шрифты.docx', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await p.waitForFunction(() => document.querySelector('#notice:not([hidden])')?.textContent.includes('Возможно нарушение отображения'), null, { timeout: 5000 });
  const note = await p.textContent('#notice');
  ok(note.includes('«ENS Шрифт Которого Нет»') && note.includes('показан шрифтом «Carlito»'), `текст предупреждения: ${note}`);
  ok(!note.includes('Open Sans') && !note.includes('Calibri'), 'вложенный шрифт и шрифт с аналогом не названы');
  ok(await p.evaluate(() => document.fonts.load('16px "Open Sans"', 'Жж').then((f) => f.length > 0)), 'Open Sans вложен в программу');
  ok(await p.$eval('select[data-command="format.fontName"]', (s) => [...s.options].some((o) => o.value === 'Open Sans')), 'Open Sans в списке шрифтов ленты');
  const fonts = await p.evaluate(() => {
    const out = [];
    window.ens.importDocx(window.ens.exportDocx(window.ens.view.state.doc, window.ens.getMeta(), 'x')).doc.descendants((n) => { for (const m of n.marks) if (m.attrs.font) out.push(m.attrs.font); });
    return out;
  });
  ok(fonts.includes('ENS Шрифт Которого Нет') && fonts.includes('Open Sans'), `имена шрифтов в файле не меняются: ${fonts}`);
  await p.context().close();
});

await test('сохранение: скачивается docx, который читается обратно', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Сохраняемый текст');
  await p.click('#qa-save');
  await p.waitForSelector('#dialog:not([hidden])');
  await p.fill('#dialog input[type=text]', 'report');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#dialog button.primary')]);
  eq(dl.suggestedFilename(), 'report.docx', 'имя файла');
  const path = join(mkdtempSync(join(tmpdir(), 'ens-')), 'out.docx');
  await dl.saveAs(path);
  const back = await p.evaluate((arr) => window.ens.importDocx(new Uint8Array(arr)).doc.textContent, [...readFileSync(path)]);
  eq(back, 'Сохраняемый текст', 'текст в файле');
  await p.waitForFunction(() => !window.ens.isDirty());
  await p.context().close();
});

await test('восстановление после закрытия без сохранения', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForSelector('.ProseMirror');
  await p.click('.ProseMirror');
  await p.keyboard.type('Важный текст, который нельзя терять');
  await p.waitForTimeout(2200);
  const p2 = await ctx.newPage();
  await p2.goto(`http://localhost:${PORT}/`);
  await p2.waitForSelector('#dialog:not([hidden])');
  ok((await p2.textContent('#dialog')).includes('Восстановление документов'), 'окно восстановления');
  await p2.click('#dialog button.primary');
  ok((await text(p2)).includes('Важный текст, который нельзя терять'), 'текст восстановлен');
  await ctx.close();
});

await test('поиск и замена всех', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('кот и кот, и ещё Кот');
  await p.keyboard.press('Control+KeyH');
  await p.fill('#findbar input[type=text] >> nth=0', 'кот');
  await p.fill('#findbar input[type=text] >> nth=1', 'пёс');
  await p.click('#findbar button:has-text("Заменить все")');
  eq(await text(p), 'пёс и пёс, и ещё пёс', 'замена без учёта регистра');
  await p.context().close();
});

await test('вставка HTML сохраняет форматирование и не пускает скрипты', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/html', '<p style="text-align:center"><b>Жирный</b> и <i>курсив</i><script>window.__x=1</script></p><ul><li>раз</li><li>два</li></ul>');
    dt.setData('text/plain', 'Жирный и курсив');
    document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  const d = JSON.stringify(await json(p));
  ok(d.includes('"strong"') && d.includes('"em"') && d.includes('bullet_list'), 'форматирование вставлено');
  ok(!d.includes('script') && !(await p.evaluate(() => window.__x)), 'скрипт не попал в документ');
  await p.context().close();
});

await test('страница: поля и ориентация меняют вид и сохраняются в файле', async () => {
  const p = await page();
  await p.click('.tab:has-text("Макет")');
  await p.selectOption('select[data-command="page.margins"]', 'narrow');
  await p.selectOption('select[data-command="page.orientation"]', 'landscape');
  const m = await p.evaluate(() => window.ens.getMeta().page);
  ok(m.w > m.h, 'альбомная');
  ok(Math.abs(m.left - 36) < 1, `поле 1,27 см, а не ${m.left}`);
  const back = await p.evaluate(() => {
    const E = window.ens;
    return E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta())).meta.page;
  });
  eq(back.w > back.h, true, 'ориентация в файле');
  await p.context().close();
});

await test('разрыв страницы: Ctrl+Enter', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('До');
  await p.keyboard.press('Control+Enter');
  await p.keyboard.type('После');
  const d = await json(p);
  eq(d.content.map((n) => n.attrs.pageBreakBefore), [false, true], 'разрыв перед вторым абзацем');
  await p.context().close();
});


// ---- Постраничная вёрстка ----
const LAYOUT_JS = `
  window.__bad = () => {
    const E = window.ens, v = E.view, g = E.geometry();
    const box = v.dom.getBoundingClientRect(), scale = box.width / v.dom.offsetWidth;
    const bad = [];
    v.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const start = pos + 1, end = pos + 1 + node.content.size, step = Math.max(1, Math.floor((end - start) / 60));
      for (let q = start; q <= end; q += step) {
        const c = v.coordsAtPos(q, 1), top = (c.top - box.top) / scale, bot = (c.bottom - box.top) / scale, mid = (top + bot) / 2;
        const p = Math.floor((mid - g.top) / g.P), s = p * g.P + g.top, e = s + g.C;
        if (top < s - 1 || bot > e + 2) bad.push({ q, p, top: Math.round(top), bot: Math.round(bot), s: Math.round(s), e: Math.round(e) });
      }
      return false;
    });
    return bad.slice(0, 5);
  };
  window.__load = (build) => {
    const E = window.ens, s = E.schema, P = (t, a) => s.nodes.paragraph.create(a || null, t ? s.text(t) : undefined);
    E.loadDoc(s.nodes.doc.create(null, build(s, P)), E.getMeta(), 'long');
  };
  window.__sig = () => [...document.querySelectorAll('.pg-pad, .pg-split, .pg-gap')].map((e) => e.className + ':' + (e.style.paddingTop || e.style.height || e.firstChild?.style?.height)).join('|');
`;
const FILL = 'Съешь ещё этих мягких французских булок, да выпей же чаю. ';
async function longPage(build) {
  const p = await page();
  await p.evaluate(LAYOUT_JS);
  await p.evaluate(`(${build.toString()})`.replace(/^\(/, 'window.__build = ').replace(/\)$/, ''));
  await p.evaluate(() => window.__load(window.__build));
  await p.waitForTimeout(400);
  return p;
}

await test('таблица: строка заголовка повторяется на каждой новой странице (копия без правки), выключили — исчезла', async () => {
  const p = await longPage((s, P) => {
    const cell = (t, h) => s.nodes[h ? 'table_header' : 'table_cell'].create(null, P(t));
    const rows = [s.nodes.table_row.create({ header: true }, [cell('Номер', 1), cell('Наименование', 1)])];
    for (let i = 1; i <= 70; i++) rows.push(s.nodes.table_row.create(null, [cell(String(i)), cell('Строка таблицы ' + i)]));
    return [P('Перед таблицей'), s.nodes.table.create(null, rows), P('После таблицы')];
  });
  await p.waitForFunction(() => document.querySelectorAll('.ProseMirror tr.pg-rhead').length >= 1);
  await p.waitForTimeout(300);
  const r = await p.evaluate(() => {
    const E = window.ens, papers = [...document.querySelectorAll('#papers .paper')].map((x) => x.getBoundingClientRect());
    const heads = [...document.querySelectorAll('.ProseMirror tr.pg-rhead')].map((tr) => {
      const b = tr.getBoundingClientRect();
      const pg = papers.findIndex((pp) => b.top >= pp.top && b.top < pp.bottom);
      const next = tr.nextElementSibling?.getBoundingClientRect();
      return { text: tr.textContent, editable: tr.isContentEditable, pg, offTop: b.top - papers[pg].top, below: next ? next.top >= b.bottom - 1 : false };
    });
    return { pages: E.pageCount(), heads, stuck: E.pagStats.stuck, top: E.geometry().top, bad: window.__bad() };
  });
  ok(r.pages >= 2, 'страниц: ' + r.pages);
  eq(r.heads.length, r.pages - 1, 'заголовок на каждой следующей странице');
  for (const h of r.heads) {
    eq(h.text, 'НомерНаименование', 'текст копии');
    ok(!h.editable, 'копия не правится');
    ok(Math.abs(h.offTop - r.top) < 3, `копия вверху страницы: ${h.offTop} ≈ ${r.top}`);
    ok(h.below, 'строка под копией');
  }
  eq([...new Set(r.heads.map((h) => h.pg))].length, r.heads.length, 'по одной копии на страницу');
  ok(!r.stuck, 'вёрстка сошлась');
  eq(r.bad, [], 'текст вне полей');
  // Без флажка «Повторять заголовок» копий нет.
  await p.evaluate(() => { const E = window.ens; let pos = -1; E.view.state.doc.descendants((n, q) => { if (pos < 0 && n.type.name === 'table_row') pos = q; return pos < 0; }); E.view.dispatch(E.view.state.tr.setNodeMarkup(pos, undefined, { header: false })); });
  await p.waitForFunction(() => !document.querySelector('.ProseMirror tr.pg-rhead'));
  await p.context().close();
});

await test('вёрстка: текст всех страниц лежит внутри полей, страниц несколько', async () => {
  const p = await longPage((s, P) => Array.from({ length: 80 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(1 + (i % 9)))));
  ok(await p.evaluate(() => window.ens.pageCount()) >= 4, 'страниц меньше четырёх');
  eq(await p.evaluate(() => window.__bad()), [], 'текст вне полей');
  eq(await p.evaluate(() => document.querySelectorAll('.paper').length), await p.evaluate(() => window.ens.pageCount()), 'подложек столько же, сколько страниц');
  await p.context().close();
});

await test('вёрстка: расчёт устойчив, отмена и «грязный» документ не затронуты', async () => {
  const p = await longPage((s, P) => Array.from({ length: 70 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(3))));
  const sig = await p.evaluate(() => window.__sig());
  // При другом масштабе строки переносятся иначе и разрывы пересчитываются; при возврате к 100% они прежние.
  for (let i = 0; i < 3; i++) { await p.evaluate(() => window.ens.run('view.zoomIn')); await p.waitForTimeout(80); }
  await p.evaluate(() => window.ens.run('view.zoomReset'));
  await p.waitForTimeout(800);
  eq(await p.evaluate(() => window.__sig()), sig, 'распорки после повторных расчётов');
  eq(await p.evaluate(() => window.ens.isDirty()), false, 'документ не «грязный» от вёрстки');
  await p.click('.ProseMirror p >> nth=0');
  await p.keyboard.press('Control+KeyZ');
  eq(await p.evaluate(() => window.ens.view.state.doc.childCount), 70, 'отмена не съела документ');
  await p.context().close();
});

await test('вёрстка: ввод в начале сдвигает текст на следующие страницы, удаление возвращает', async () => {
  const p = await longPage((s, P) => Array.from({ length: 50 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(3))));
  const before = await p.evaluate(() => window.ens.pageCount());
  const sig = await p.evaluate(() => window.__sig());
  await p.click('.ProseMirror p >> nth=0');
  await p.keyboard.press('Control+Home');
  for (let i = 0; i < 40; i++) await p.keyboard.press('Enter');
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => window.ens.pageCount()) > before, 'число страниц не выросло');
  eq(await p.evaluate(() => window.__bad()), [], 'текст вне полей после ввода');
  for (let i = 0; i < 40; i++) await p.keyboard.press('Backspace');
  await p.waitForTimeout(200);
  eq(await p.evaluate(() => window.ens.pageCount()), before, 'число страниц вернулось');
  eq(await p.evaluate(() => window.__sig()), sig, 'распорки вернулись');
  await p.context().close();
});

await test('вёрстка: абзацы рвутся минимум по две строки с каждой стороны', async () => {
  const p = await longPage((s, P) => Array.from({ length: 160 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(2 + (i % 6)))));
  const res = await p.evaluate(() => {
    const E = window.ens, v = E.view, out = [];
    for (const w of document.querySelectorAll('.pg-split')) {
      const pos = v.posAtDOM(w, 0), $p = v.state.doc.resolve(pos), start = $p.start(), end = $p.end();
      const tops = (a, b) => { const set = new Set(); for (let q = a; q <= b; q++) set.add(Math.round(v.coordsAtPos(q, 1).top)); return set.size; };
      out.push([tops(start, pos - 1), tops(pos, end)]);
    }
    return out;
  });
  ok(res.length >= 2, `рваных абзацев мало: ${res.length}`);
  for (const [a, b] of res) ok(a >= 2 && b >= 2, `строк до разрыва ${a}, после ${b}`);
  await p.context().close();
});

await test('вёрстка: заголовок не остаётся один в конце страницы', async () => {
  const p = await page();
  await p.evaluate(LAYOUT_JS);
  const bad = [];
  for (let k = 20; k < 52; k++) {
    const r = await p.evaluate((k) => {
      window.__load((s, P) => [...Array.from({ length: k }, (_, i) => P('Строка ' + i)), s.nodes.heading.create({ level: 2 }, s.text('Заголовок раздела')), P('Текст после заголовка, первая строка.'), P('Ещё строка.'), P('И ещё.')]);
      return new Promise((res) => setTimeout(() => {
        const E = window.ens, v = E.view, g = E.geometry(), box = v.dom.getBoundingClientRect(), sc = box.width / v.dom.offsetWidth;
        let h, n; v.state.doc.forEach((node, off) => { if (node.type.name === 'heading') { h = off + 1; n = off + node.nodeSize + 1; } });
        const page = (q) => Math.floor((((v.coordsAtPos(q, 1).top - box.top) / sc) - g.top) / g.P);
        res([page(h), page(n)]);
      }, 250));
    }, k);
    if (r[0] !== r[1]) bad.push([k, r]);
  }
  eq(bad, [], 'заголовок на одной странице, текст на другой');
  await p.context().close();
});

await test('вёрстка: разрыв страницы начинает новую страницу, таблица рвётся по строкам', async () => {
  const p = await longPage((s, P) => {
    const cell = (t) => s.nodes.table_cell.create(null, P(t));
    const rows = Array.from({ length: 45 }, (_, i) => s.nodes.table_row.create(null, [cell('Строка ' + i), cell('Значение ' + i)]));
    return [P('До разрыва'), P('После разрыва', { pageBreakBefore: true }), s.nodes.table.create({ borders: true }, rows), P('После таблицы')];
  });
  const r = await p.evaluate(() => {
    const E = window.ens, v = E.view, g = E.geometry(), box = v.dom.getBoundingClientRect(), sc = box.width / v.dom.offsetWidth;
    const page = (q) => Math.floor((((v.coordsAtPos(q, 1).top - box.top) / sc) - g.top) / g.P);
    return { first: page(1), second: page(v.state.doc.child(0).nodeSize + 1), pages: E.pageCount(), gaps: document.querySelectorAll('tr.pg-gap').length };
  });
  eq([r.first, r.second], [0, 1], 'разрыв страницы');
  ok(r.pages >= 3 && r.gaps >= 1, `таблица не разбита: страниц ${r.pages}, разрывов ${r.gaps}`);
  eq(await p.evaluate(() => window.__bad()), [], 'текст таблицы вне полей');
  await p.context().close();
});

await test('вёрстка: смена поля и ориентации пересчитывает страницы; в docx страниц столько же', async () => {
  const p = await longPage((s, P) => Array.from({ length: 60 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(3))));
  const normal = await p.evaluate(() => window.ens.pageCount());
  await p.click('.tab:has-text("Макет")');
  await p.selectOption('select[data-command="page.margins"]', 'wide');
  await p.waitForTimeout(250);
  const wide = await p.evaluate(() => window.ens.pageCount());
  ok(wide > normal, `широкие поля: ${wide} страниц, обычные: ${normal}`);
  eq(await p.evaluate(() => window.__bad()), [], 'текст вне полей при широких полях');
  await p.selectOption('select[data-command="page.orientation"]', 'landscape');
  await p.waitForTimeout(250);
  eq(await p.evaluate(() => window.__bad()), [], 'текст вне полей в альбомной');
  await p.context().close();
});

await test('вёрстка: большой документ (3000 абзацев) считается быстро', async () => {
  const p = await page();
  await p.evaluate(LAYOUT_JS);
  const ms = await p.evaluate(() => {
    const t0 = performance.now();
    window.__load((s, P) => Array.from({ length: 3000 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(1 + (i % 4)))));
    return new Promise((res) => setTimeout(() => res(performance.now() - t0), 50));
  });
  await p.waitForFunction(() => window.ens.pageCount() > 50, null, { timeout: 15000 });
  const typing = await p.evaluate(async () => {
    const E = window.ens, v = E.view, t0 = performance.now();
    for (let i = 0; i < 20; i++) { v.dispatch(v.state.tr.insertText('я', 5)); await new Promise((r) => setTimeout(r, 0)); }
    return (performance.now() - t0) / 20;
  });
  console.log(`      загрузка 3000 абзацев ≈ ${Math.round(ms)} мс, страниц ${await p.evaluate(() => window.ens.pageCount())}, расчёт ≈ ${Math.round(await p.evaluate(() => window.ens.pagStats.ms))} мс, правка ≈ ${Math.round(typing)} мс`);
  ok(typing < 60, `правка в большом документе занимает ${Math.round(typing)} мс`);
  await p.context().close();
});


// ---- Колонтитулы и печать ----
await test('колонтитулы: на каждом листе свой номер «Страница N из M», на первом — особый колонтитул', async () => {
  const p = await page();
  await p.evaluate(LAYOUT_JS);
  await p.evaluate((arr) => {
    const E = window.ens;
    const x = E.importDocx(new Uint8Array(arr));
    const s = E.schema;
    const body = [...x.doc.content.content];
    for (let i = 0; i < 70; i++) body.push(s.nodes.paragraph.create(null, s.text(`Абзац ${i}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(3))));
    E.loadDoc(s.nodes.doc.create(null, body), x.meta, 'hf');
  }, fixture('header.docx'));
  await p.waitForTimeout(400);
  const r = await p.evaluate(() => [...document.querySelectorAll('.paper')].map((el) => ({ h: el.querySelector('.hf-header')?.textContent ?? '', f: el.querySelector('.hf-footer')?.textContent ?? '' })));
  ok(r.length >= 3, `страниц ${r.length}`);
  eq(r[0].h, 'Титульный лист', 'первая страница');
  eq(r[1].h, 'Колонтитул документа', 'вторая страница');
  eq(r.map((x) => x.f), r.map((_, i) => (i === 0 ? '' : `Страница ${i + 1} из ${r.length}`)), 'номера страниц в нижнем колонтитуле (на первой странице колонтитула нет)');
  eq(await p.evaluate(() => window.__bad()), [], 'текст вне полей');
  await p.context().close();
});

await test('колонтитулы: высокий колонтитул сдвигает текст вниз, как в Word', async () => {
  const p = await longPage((s, P) => Array.from({ length: 60 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(3))));
  const before = await p.evaluate(() => ({ top: window.ens.effPage().top, pages: window.ens.pageCount() }));
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const m = E.getMeta();
    m.hf.header = s.nodes.doc.create(null, Array.from({ length: 6 }, (_, i) => P('Строка шапки ' + i))).toJSON();
    E.loadDoc(E.view.state.doc, m, 'hf');
  });
  await p.waitForTimeout(400);
  const after = await p.evaluate(() => ({ top: window.ens.effPage().top, pages: window.ens.pageCount() }));
  ok(after.top > before.top + 30, `верхнее поле ${before.top} → ${after.top}`);
  ok(after.pages >= before.pages, 'страниц не стало меньше');
  eq(await p.evaluate(() => window.__bad()), [], 'текст вне полей под высоким колонтитулом');
  await p.context().close();
});

await test('колонтитулы: правка двойным щелчком по полю листа, номер страницы из ленты, отмена внутри колонтитула', async () => {
  const p = await longPage((s, P) => Array.from({ length: 60 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(3))));
  const box = await p.evaluate(() => { const r = document.getElementById('sheet').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 20 }; });
  await p.mouse.dblclick(box.x, box.y);
  await p.waitForSelector('.hf-edit');
  await p.keyboard.type('Заголовок страницы');
  eq(await p.evaluate(() => window.ens.isDirty()), true, 'документ изменён');
  await p.keyboard.press('Control+KeyB');
  await p.keyboard.press('Control+KeyZ');
  await p.keyboard.press('Control+KeyZ');
  ok((await p.evaluate(() => window.ens.getMeta().hf.header)) === null, 'отмена внутри колонтитула вернула пустоту');
  await p.keyboard.type('Верх');
  await p.click('.btn[data-command="hf.close"]');
  await p.waitForFunction(() => !document.querySelector('.hf-edit'));
  const first = await p.evaluate(() => document.querySelectorAll('.paper')[0].querySelector('.hf-header')?.textContent);
  eq(first, 'Верх', 'колонтитул показан на листе');
  eq(await p.evaluate(() => document.querySelectorAll('.paper')[2].querySelector('.hf-header')?.textContent), 'Верх', 'и на третьем листе');
  await p.click('.tab:has-text("Вставка")');
  await p.selectOption('select[data-command="insert.pageNumber"]', 'footer-right');
  const foot = await p.evaluate(() => { const f = document.querySelectorAll('.paper')[1].querySelector('.hf-footer'); return [f?.textContent, f?.firstElementChild?.style.textAlign]; });
  eq(foot, ['2', 'right'], 'номер страницы справа внизу');
  const saved = await p.evaluate(() => { const E = window.ens; const b = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'x')); return JSON.stringify(b.meta.hf); });
  ok(saved.includes('Верх') && saved.includes('"kind":"page"'), 'колонтитулы сохранены в docx');
  await p.context().close();
});

await test('печать: страницы вплотную, колонтитулы на каждой, число страниц PDF = числу листов', async () => {
  const p = await longPage((s, P) => Array.from({ length: 75 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(3))));
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, m = E.getMeta();
    m.hf.footer = s.nodes.doc.create(null, [s.nodes.paragraph.create({ align: 'center' }, [s.text('Стр. '), s.nodes.field.create({ kind: 'page' }), s.text(' из '), s.nodes.field.create({ kind: 'pages' })])]).toJSON();
    E.loadDoc(E.view.state.doc, m, 'print');
  });
  await p.waitForTimeout(300);
  const sheets = await p.evaluate(() => window.ens.pageCount());
  await p.evaluate(() => window.ens.printPrepare());
  const gap = await p.evaluate(() => { const ps = [...document.querySelectorAll('.paper')].map((e) => e.offsetTop); const H = window.ens.geometry().H; return ps.every((t, i) => Math.abs(t - i * H) < 1); });
  ok(gap, 'листы стоят вплотную');
  await p.emulateMedia({ media: 'print' });
  const pdf = join(mkdtempSync(join(tmpdir(), 'ens-pdf-')), 'out.pdf');
  await p.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
  const info = execSync(`pdfinfo "${pdf}"`).toString();
  const n = +/Pages:\s+(\d+)/.exec(info)[1];
  eq(n, sheets, 'страниц в PDF');
  const third = execSync(`pdftotext -f 3 -l 3 -layout "${pdf}" -`).toString();
  ok(third.includes(`Стр. 3 из ${sheets}`), `нижний колонтитул третьей страницы: ${third.slice(-120)}`);
  await p.evaluate(() => window.ens.printRestore());
  await p.context().close();
});

/** PDF текущего документа: слова каждого листа не выходят за поля (колонтитул не считается). */
async function printedInside(p, footer) {
  await p.evaluate(() => window.ens.printPrepare());
  await p.emulateMedia({ media: 'print' });
  const pdf = join(mkdtempSync(join(tmpdir(), 'ens-pdf-')), 'out.pdf');
  await p.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
  const pages = execSync(`pdftotext -bbox "${pdf}" -`).toString().split('<page ').slice(1);
  const sheets = await p.evaluate(() => window.ens.pageCount());
  eq(pages.length, sheets, 'листов в PDF');
  const bad = [], firsts = [], foot = [];
  pages.forEach((page, i) => {
    let words = [...page.matchAll(/yMin="([\d.]+)"[^>]*yMax="([\d.]+)">([^<]*)</g)].map((m) => ({ top: +m[1], bottom: +m[2], t: m[3] }));
    if (footer) {
      const at = words.find((w) => w.t === 'Стр.' && w.top > 785);
      if (at) { foot.push(Math.round(at.top)); words = words.filter((w) => Math.abs(w.top - at.top) > 2); }
      else bad.push([i + 1, 'нет колонтитула внизу']);
    }
    if (!words.length) return;
    firsts.push(Math.round(Math.min(...words.map((w) => w.top))));
    for (const w of words) if (w.top < 54 || w.bottom > 788) bad.push([i + 1, w.t, Math.round(w.top), Math.round(w.bottom)]);
  });
  eq(bad.slice(0, 5), [], 'слова за полями листов в PDF');
  await p.emulateMedia({ media: null });
  await p.evaluate(() => window.ens.printRestore());
  return { sheets, firsts, foot };
}
const printDoc = (p) => p.evaluate(() => {
  const E = window.ens, s = E.schema, m = E.getMeta();
  const P = (t) => s.nodes.paragraph.create(null, s.text(t));
  const F = 'Съешь ещё этих мягких французских булок, да выпей же чаю. ';
  const cell = (t) => s.nodes.table_cell.create(null, P(t));
  m.hf.footer = s.nodes.doc.create(null, [s.nodes.paragraph.create({ align: 'center' }, [s.text('Стр. '), s.nodes.field.create({ kind: 'page' })])]).toJSON();
  E.loadDoc(s.nodes.doc.create(null, [
    s.nodes.toc.create({ levels: 1 }),
    ...Array.from({ length: 60 }, (_, i) => s.nodes.heading.create({ level: 1 }, s.text(`Раздел ${i + 1}`))),
    ...Array.from({ length: 25 }, (_, i) => P(`Абзац ${i + 1}. ` + F.repeat(3 + (i % 4)))),
    s.nodes.table.create({ borders: true }, Array.from({ length: 90 }, (_, r) => s.nodes.table_row.create(null, [cell(`Ячейка ${r}`), cell('текст')]))),
    P(F.repeat(120)),
    s.nodes.section_break.create({ page: { ...m.page } }),
    ...Array.from({ length: 30 }, (_, i) => P(`После разрыва ${i + 1}. ` + F.repeat(3))),
  ]), m, 'print');
});

await test('печать: на всех листах PDF текст в пределах полей (абзацы, таблица, оглавление, разрыв раздела)', async () => {
  const p = await page();
  await printDoc(p);
  await p.waitForTimeout(3000);
  const r = await printedInside(p, true);
  ok(r.sheets >= 8, `листов: ${r.sheets}`);
  // Колонтитул на первом и последнем листе на одной высоте: сдвиг не копится.
  ok(Math.max(...r.foot) - Math.min(...r.foot) <= 1, `колонтитулы по листам: ${r.foot}`);
  // Первая строка на каждом листе у верхнего поля (у заголовка — с его интервалом сверху).
  ok(Math.max(...r.firsts) - Math.min(...r.firsts) <= 14, `верх текста по листам: ${r.firsts}`);
  await p.context().close();
});

await test('печать в версии для РЕД ОС 7 (помощник): тот же PDF без выхода за поля', async () => {
  const { p } = await localApp('', (cmd) => (cmd === 'recovery_list' ? [] : null));
  await printDoc(p);
  await p.waitForTimeout(3000);
  const r = await printedInside(p, true);
  ok(r.sheets >= 8, `листов: ${r.sheets}`);
  await p.context().close();
});

// ---- Колонки ----
const COLS_JS = `
  // Знаки вне своих колонок: каждый знак должен лежать внутри прямоугольника одной из колонок своего листа.
  window.__colBad = () => {
    const E = window.ens, v = E.view, boxes = E.pageBoxes(), papers = [...document.querySelectorAll('.paper')];
    const scale = v.dom.getBoundingClientRect().width / v.dom.offsetWidth;
    const rects = [];
    boxes.forEach((b, i) => {
      const pr = papers[i].getBoundingClientRect();
      const top = pr.top + b.eff.top * E.PX * scale, bottom = pr.top + (b.H - b.eff.bottom * E.PX) * scale;
      const left = pr.left + b.page.left * E.PX * scale;
      if (!b.cols) { rects.push({ i, k: 0, l: left, r: pr.left + (b.W - b.page.right * E.PX) * scale, top, bottom }); return; }
      b.cols.x.forEach((x, k) => rects.push({ i, k, l: left + x * scale, r: left + (x + b.cols.w[k]) * scale, top, bottom }));
    });
    const bad = [], used = new Set();
    v.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const start = pos + 1, end = pos + 1 + node.content.size;
      for (let q = start; q < end; q++) {
        const c = v.coordsAtPos(q, 1), x = c.left + 1, y = (c.top + c.bottom) / 2;
        const r = rects.find((r) => x >= r.l - 2 && x <= r.r + 2 && y >= r.top - 2 && y <= r.bottom + 2);
        if (!r) bad.push({ q, x: Math.round(x), y: Math.round(y) }); else used.add(r.i + ':' + r.k);
      }
      return false;
    });
    return { bad: bad.slice(0, 5), used: [...used].sort() };
  };
  window.__cols = (n, extra) => {
    const E = window.ens, m = E.getMeta();
    m.page = { ...m.page, cols: n, colSpace: 35.4, ...(extra || {}) };
    E.loadDoc(E.view.state.doc, m, 'long');
  };
`;
async function colPage(n, count = 60, extra) {
  const p = await longPage(count === 60 ? (s, P) => Array.from({ length: 60 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(1 + (i % 5)))) : (s, P) => Array.from({ length: 70 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(1 + (i % 5)))));
  await p.evaluate(COLS_JS);
  await p.evaluate(([n, extra]) => window.__cols(n, extra), [n, extra]);
  await p.waitForTimeout(400);
  return p;
}

await test('колонки: текст перетекает из колонки в колонку и со страницы на страницу, знаки внутри колонок', async () => {
  const one = await longPage((s, P) => Array.from({ length: 60 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(1 + (i % 5)))));
  const single = await one.evaluate(() => window.ens.pageCount());
  await one.context().close();
  for (const [n, count] of [[2, 60], [3, 60], [2, 70]]) {
    const p = await colPage(n, count);
    const r = await p.evaluate(() => window.__colBad());
    eq(r.bad, [], `знаки вне колонок (${n})`);
    eq(await p.evaluate(() => window.ens.pagStats.stuck), false, `расчёт сошёлся (${n}, ${count})`);
    // Каждая колонка первых двух листов начинается ровно у верхнего поля.
    const tops = await p.evaluate(() => {
      const E = window.ens, v = E.view, boxes = E.pageBoxes(), papers = [...document.querySelectorAll('.paper')];
      const out = {};
      v.state.doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        for (let q = pos + 1; q < pos + 1 + node.content.size; q += 3) {
          const c = v.coordsAtPos(q, 1);
          papers.slice(0, 2).forEach((pp, i) => {
            const r = pp.getBoundingClientRect(), b = boxes[i];
            if (c.top < r.top || c.top > r.bottom) return;
            const k = b.cols.x.findIndex((x, j) => c.left - r.left - b.page.left * E.PX >= x - 2 && c.left - r.left - b.page.left * E.PX <= x + b.cols.w[j] + 2);
            const key = i + ':' + k, d = c.top - (r.top + b.eff.top * E.PX);
            if (!(key in out) || d < out[key]) out[key] = Math.round(d);
          });
        }
        return false;
      });
      return out;
    });
    ok(Object.values(tops).every((d) => Math.abs(d) <= 4), `колонки начинаются не у верхнего поля (${n}, ${count}): ${JSON.stringify(tops)}`);
    const pages = await p.evaluate(() => window.ens.pageCount());
    for (let k = 0; k < n; k++) ok(r.used.includes(`0:${k}`) && r.used.includes(`1:${k}`), `колонка ${k + 1} на листах 1 и 2 занята (${n}): ${r.used}`);
    ok(pages >= 2 && pages <= single + 1, `листов ${pages}, одной полосой ${single}`);
    eq(await p.evaluate(() => document.querySelectorAll('.paper').length), pages, 'подложек столько же, сколько листов');
    // Поток не длиннее листов: внизу нет пустого места после последнего листа.
    const tail = await p.evaluate(() => { const b = window.ens.pageBoxes().at(-1); return Math.round(window.ens.view.dom.offsetHeight - (b.top + b.H)); });
    ok(tail <= 2, `лишняя высота после последнего листа: ${tail}`);
    const sig = await p.evaluate(() => window.__sig() + [...document.querySelectorAll('.pg-col')].map((e) => e.style.cssText).join('|'));
    // При другом масштабе разрывы пересчитываются, при возврате к 100% они прежние.
    await p.evaluate(() => window.ens.run('view.zoomIn'));
    await p.waitForTimeout(150);
    await p.evaluate(() => window.ens.run('view.zoomReset'));
    await p.waitForTimeout(800);
    eq(await p.evaluate(() => window.__sig() + [...document.querySelectorAll('.pg-col')].map((e) => e.style.cssText).join('|')), sig, `расчёт устойчив (${n})`);
    eq(await p.evaluate(() => window.ens.isDirty()), false, 'документ не «грязный» от вёрстки');
    await p.context().close();
  }
});

await test('колонки: абзац на стыке колонок — щелчок и ввод в хвосте во второй колонке, выделение', async () => {
  const p = await colPage(2);
  // Абзац, начатый в первой колонке и продолженный во второй: позиция в хвосте.
  const q = await p.evaluate(() => {
    const seg = document.querySelector('.pg-colseg');
    const v = window.ens.view;
    return seg ? v.posAtDOM(seg.firstChild, 3) : null;
  });
  ok(q != null, 'нет абзаца, перетекающего в другую колонку');
  const at = await p.evaluate((q) => { const c = window.ens.view.coordsAtPos(q, 1); return { x: c.left + 1, y: (c.top + c.bottom) / 2 }; }, q);
  await p.mouse.click(at.x, at.y);
  const head = await p.evaluate(() => window.ens.view.state.selection.head);
  ok(Math.abs(head - q) <= 1, `курсор после щелчка: ${head}, ожидалось около ${q}`);
  await p.keyboard.type('ВСТАВКА');
  const t = await p.evaluate((h) => window.ens.view.state.doc.textBetween(h - 1, h + 9), head);
  ok(t.includes('ВСТАВКА'), `введено не там: ${t}`);
  await p.waitForTimeout(200);
  eq((await p.evaluate(() => window.__colBad())).bad, [], 'знаки внутри колонок после ввода');
  // Выделение протаскиванием из первой колонки во вторую.
  const a = await p.evaluate(() => { const v = window.ens.view; const c = v.coordsAtPos(5, 1); return { x: c.left + 1, y: (c.top + c.bottom) / 2 }; });
  await p.mouse.move(a.x, a.y);
  await p.mouse.down();
  await p.mouse.move(at.x + 20, at.y, { steps: 5 });
  await p.mouse.up();
  const sel = await p.evaluate(() => { const s = window.ens.view.state.selection; return [s.from, s.to]; });
  ok(sel[0] <= 6 && sel[1] > q, `выделение через колонки: ${sel}`);
  await p.context().close();
});

await test('колонки: меню «Колонки», разрыв колонки Ctrl+Shift+Enter, «Другие колонки…» с разделителем', async () => {
  const p = await longPage((s, P) => Array.from({ length: 12 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(2))));
  await p.evaluate(COLS_JS);
  await p.click('.tab:has-text("Макет")');
  await p.click('#ribbon [data-command="layout.columns"]');
  await p.click('.columns-menu button:has-text("Две")');
  eq(await p.evaluate(() => window.ens.getMeta().page.cols), 2, 'две колонки');
  await p.waitForTimeout(200);
  // Разрыв колонки перед третьим абзацем: он начинает вторую колонку.
  const pos3 = await p.evaluate(() => { let r = 0, k = 0; window.ens.view.state.doc.forEach((n, off) => { if (k++ === 2) r = off + 1; }); return r; });
  await p.evaluate((q) => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, q))); E.view.focus(); }, pos3);
  await p.keyboard.press('Control+Shift+Enter');
  await p.waitForTimeout(200);
  const r = await p.evaluate(() => {
    const v = window.ens.view, els = [];
    v.state.doc.forEach((n, off) => els.push({ col: !!n.attrs.colBreakBefore, r: v.nodeDOM(off).getBoundingClientRect() }));
    const i = els.findIndex((e) => e.col);
    return { i, firstLeft: els[0].r.left, brokeLeft: els[i].r.left, brokeTop: els[i].r.top, firstTop: els[0].r.top };
  });
  ok(r.i === 3, `разрыв колонки у нового абзаца: ${r.i}`);
  ok(r.brokeLeft > r.firstLeft + 100 && Math.abs(r.brokeTop - r.firstTop) < 2, `абзац после разрыва — вверху второй колонки: ${JSON.stringify(r)}`);
  eq((await p.evaluate(() => window.__colBad())).bad, [], 'знаки внутри колонок');
  // «Другие колонки…»: три колонки, промежуток 1 см, разделитель.
  await p.click('#ribbon [data-command="layout.columns"]');
  await p.click('.columns-menu button:has-text("Другие колонки")');
  await p.fill('.modal input[type=number]', '3');
  await p.locator('.modal input[type=number]').dispatchEvent('input');
  await p.fill('.modal .dlg-row:has-text("Промежуток") input', '1');
  await p.check('.modal .dlg-row:has-text("Разделитель") input');
  await p.click('.modal button:has-text("ОК")');
  await p.waitForTimeout(300);
  const m = await p.evaluate(() => window.ens.getMeta().page);
  ok(m.cols === 3 && m.colSep && Math.abs(m.colSpace - 28.35) < 0.1, `параметры: ${JSON.stringify(m)}`);
  eq(await p.evaluate(() => document.querySelectorAll('.paper:first-child .col-sep').length), 2, 'две линии-разделителя на первом листе');
  // Обратно одна колонка.
  await p.click('#ribbon [data-command="layout.columns"]');
  await p.click('.columns-menu button:has-text("Одна")');
  await p.waitForTimeout(200);
  eq(await p.evaluate(() => document.querySelectorAll('.pg-col, .col-sep').length), 0, 'одна колонка — без смещений и линий');
  await p.context().close();
});

await test('колонки: неравные (слева), docx — ширины, разделитель и разрыв колонки туда и обратно', async () => {
  const p = await colPage(2, 60, { colW: [1, 2], colSep: true });
  eq((await p.evaluate(() => window.__colBad())).bad, [], 'знаки внутри неравных колонок');
  eq(await p.evaluate(() => window.ens.pagStats.stuck), false, 'расчёт сошёлся');
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const doc = s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('Один')), s.nodes.paragraph.create({ colBreakBefore: true }, s.text('Два'))]);
    const m = { ...E.getMeta(), page: { ...E.getMeta().page, cols: 2, colSpace: 20, colW: [150, 300], colSep: true } };
    const bytes = E.exportDocx(doc, m, 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    return { xml, page: back.meta.page, br: back.doc.child(1).attrs.colBreakBefore, n: back.doc.childCount, t: back.doc.textContent };
  });
  ok(/<w:cols w:num="2" w:space="400" w:sep="1" w:equalWidth="0"><w:col w:w="3000" w:space="400"\/><w:col w:w="6000"\/><\/w:cols>/.test(r.xml), `w:cols: ${r.xml.match(/<w:cols.*?(\/>|<\/w:cols>)/)?.[0]}`);
  ok(r.xml.includes('<w:br w:type="column"/>'), 'разрыв колонки в файле');
  eq([r.page.cols, r.page.colSpace, r.page.colW, r.page.colSep], [2, 20, [150, 300], true], 'колонки после чтения');
  eq([r.br, r.n, r.t], [true, 2, 'ОдинДва'], 'разрыв колонки после чтения, лишних абзацев нет');
  await p.context().close();
});
await test('колонки: раздел с колонками между разделами в одну полосу; список и таблица в колонках', async () => {
  const p = await longPage((s, P) => {
    const F = 'Съешь ещё этих мягких французских булок, да выпей же чаю. ';
    const A4 = { w: 595.3, h: 841.9, top: 56.7, bottom: 56.7, left: 85, right: 42.5 };
    const item = (t) => s.nodes.list_item.create(null, [P(t)]);
    const cell = (t) => s.nodes.table_cell.create(null, P(t));
    const rows = Array.from({ length: 40 }, (_, r) => s.nodes.table_row.create(null, [cell(`Ячейка ${r}.1`), cell(`Ячейка ${r}.2`)]));
    return [
      ...Array.from({ length: 5 }, (_, i) => P(`Вступление ${i + 1}. ` + F.repeat(3))),
      s.nodes.section_break.create({ page: { ...A4, cols: 2, colSpace: 35.4 } }),
      ...Array.from({ length: 30 }, (_, i) => P(`Колонки ${i + 1}. ` + F.repeat(1 + (i % 4)))),
      s.nodes.bullet_list.create(null, Array.from({ length: 12 }, (_, i) => item(`Пункт ${i + 1}. ` + F))),
      s.nodes.table.create({ borders: true }, rows),
      ...Array.from({ length: 30 }, (_, i) => P(`Ещё ${i + 1}. ` + F.repeat(1 + (i % 3)))),
      s.nodes.section_break.create({ page: { ...A4 } }),
      ...Array.from({ length: 5 }, (_, i) => P(`Заключение ${i + 1}. ` + F.repeat(3))),
    ];
  });
  await p.evaluate(COLS_JS);
  await p.waitForTimeout(300);
  const r = await p.evaluate(() => window.__colBad());
  eq(r.bad, [], 'знаки вне колонок и полей');
  eq(await p.evaluate(() => window.ens.pagStats.stuck), false, 'расчёт сошёлся');
  ok(r.used.includes('1:0') && r.used.includes('1:1'), `второй лист — в две колонки: ${r.used}`);
  // Заключение — с нового листа, вверху, а не там, где кончился поток колонок.
  const c = await p.evaluate(() => {
    const E = window.ens, v = E.view, boxes = E.pageBoxes(), papers = [...document.querySelectorAll('.paper')];
    let pos = 0; v.state.doc.forEach((n, off) => { if (n.textContent.startsWith('Заключение 1')) pos = off; });
    const top = v.nodeDOM(pos).getBoundingClientRect().top, last = papers.length - 1;
    const pr = papers[last].getBoundingClientRect();
    return { d: Math.round(top - (pr.top + boxes[last].eff.top * E.PX)), tail: Math.round(v.dom.offsetHeight - (boxes[last].top + boxes[last].H)) };
  });
  ok(Math.abs(c.d) <= 2, `заключение не вверху последнего листа: ${c.d}`);
  ok(c.tail <= 2, `лишняя высота после последнего листа: ${c.tail}`);
  await p.context().close();
});


/** Строки текста, вышедшие за поля своего листа (с учётом масштаба). */
const OVERFLOW = () => {
  const E = window.ens, v = E.view, boxes = E.pageBoxes(), papers = [...document.querySelectorAll('.paper')];
  const z = parseFloat(document.getElementById('zoom-val').textContent) / 100;
  let n = 0;
  const walker = document.createTreeWalker(v.dom, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.textContent.trim() || t.parentElement.closest('.fn-area, .pg-rhead')) continue;
    const rg = document.createRange(); rg.selectNodeContents(t);
    for (const q of rg.getClientRects()) {
      const mid = (q.top + q.bottom) / 2;
      if (!papers.some((el, i) => { const pr = el.getBoundingClientRect(), b = boxes[i]; return mid >= pr.top + b.eff.top * E.PX * z - 2 && mid <= pr.bottom - b.eff.bottom * E.PX * z + 2; })) n++;
    }
  }
  return n;
};

await test('вёрстка: руководство пользователя не выходит за поля листов при любом масштабе', async () => {
  const p = await page();
  await p.evaluate((a) => { const E = window.ens; const r = E.importDocx(new Uint8Array(a)); E.loadDoc(r.doc, r.meta, 'guide'); }, [...readFileSync(join(root, '../../docs/export/ENS-Office-User-Guide.docx'))]);
  await p.waitForTimeout(2500);
  eq(await p.evaluate(OVERFLOW), 0, '100%');
  // Открытие при уже загруженных шрифтах (как на CI и у пользователя при повторном открытии): расчёт страниц
  // успевает раньше, чем табуляции с точками получают ширину, и обязан повториться после них.
  await p.evaluate(() => { const E = window.ens; E.loadDoc(E.view.state.doc, E.getMeta(), 'again'); });
  await p.waitForTimeout(2500);
  eq(await p.evaluate(OVERFLOW), 0, 'повторное открытие');
  for (const steps of [1, 3, -1, -4, 0]) {
    await p.evaluate((n) => { window.ens.run('view.zoomReset'); for (let i = 0; i < Math.abs(n); i++) window.ens.run(n > 0 ? 'view.zoomIn' : 'view.zoomOut'); }, steps);
    await p.waitForTimeout(2500);
    eq(await p.evaluate(OVERFLOW), 0, `шагов масштаба: ${steps}`);
  }
  await p.context().close();
});

/** Разбиение на листы: для каждого листа — какие абзацы на нём и по сколько строк. */
const LINES = () => {
  const papers = [...document.querySelectorAll('.paper')].map((e) => e.getBoundingClientRect());
  const out = papers.map(() => []);
  [...window.ens.view.dom.querySelectorAll('p,h1,h2,h3,h4,h5,h6,.toc-row,.biblio-row')].forEach((el, n) => {
    const rg = document.createRange(); rg.selectNodeContents(el);
    const seen = [];
    for (const q of rg.getClientRects()) {
      if (q.width < 0.5 || seen.some((t) => Math.abs(t - q.bottom) < q.height * 0.6)) continue;
      seen.push(q.bottom);
      const mid = (q.top + q.bottom) / 2, i = papers.findIndex((r) => mid >= r.top && mid <= r.bottom);
      if (i < 0) continue;
      const last = out[i][out[i].length - 1];
      if (last?.[0] === n) last[1]++; else out[i].push([n, 1]);
    }
  });
  return out.map((x) => x.map((y) => y.join(':')).join(' '));
};

await test('вёрстка: разбиение на страницы не зависит от масштаба (50–200%), в том числе при печати', async () => {
  const p = await page();
  await p.setViewportSize({ width: 1920, height: 1057 });
  await p.evaluate((a) => { const E = window.ens; const r = E.importDocx(new Uint8Array(a)); E.loadDoc(r.doc, r.meta, 'guide'); }, [...readFileSync(join(root, '../../docs/export/ENS-Office-User-Guide.docx'))]);
  await p.waitForTimeout(3000);
  const zoomTo = (z) => p.evaluate((n) => { window.ens.run('view.zoomReset'); for (let i = 0; i < Math.abs(n); i++) window.ens.run(n > 0 ? 'view.zoomIn' : 'view.zoomOut'); }, (z - 100) / 10);
  const base = await p.evaluate(LINES);
  ok(base.length > 20, `листов: ${base.length}`);
  for (let z = 50; z <= 200; z += 10) {
    await zoomTo(z);
    await p.waitForTimeout(500);
    const now = await p.evaluate(LINES);
    eq(now.length, base.length, `${z}%: число листов`);
    eq(now.map((x, i) => (x === base[i] ? null : i + 1)).filter(Boolean), [], `${z}%: листы с другими строками`);
  }
  const print = async (z) => {
    await zoomTo(z);
    await p.waitForTimeout(500);
    await p.evaluate(() => window.ens.printPrepare());
    await p.emulateMedia({ media: 'print' });
    const pdf = join(mkdtempSync(join(tmpdir(), 'ens-pdf-')), 'out.pdf');
    await p.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
    await p.emulateMedia({ media: null });
    await p.evaluate(() => window.ens.printRestore());
    return execSync(`pdftotext -layout "${pdf}" -`).toString().split('\f');
  };
  const at100 = await print(100);
  for (const z of [50, 110, 180]) {
    const now = await print(z);
    eq(now.length, at100.length, `печать при ${z}%: число листов`);
    eq(now.map((x, i) => (x === at100[i] ? null : i + 1)).filter(Boolean), [], `печать при ${z}%: листы с другим текстом`);
  }
  await p.context().close();
});

await test('вёрстка: длинные оглавление и список литературы делятся по страницам между строками', async () => {
  const p = await longPage((s, P) => [
    s.nodes.toc.create({ levels: 1 }),
    ...Array.from({ length: 130 }, (_, i) => s.nodes.heading.create({ level: 1 }, s.text(`Раздел номер ${i + 1}`))),
    s.nodes.biblio.create(),
    P('Конец.'),
  ]);
  await p.evaluate(() => {
    const E = window.ens, d = E.view.state.doc;
    E.view.dispatch(E.view.state.tr.setDocAttribute('sources', Array.from({ length: 90 }, (_, i) => ({ id: i + 1, kind: 'book', authors: [`Автор ${i + 1}`], title: `Книга с довольно длинным названием номер ${i + 1}`, year: '2020' }))));
  });
  await p.waitForTimeout(2500);
  const r = await p.evaluate(() => ({ toc: document.querySelectorAll('.ProseMirror .toc-row').length, bib: document.querySelectorAll('.ProseMirror .biblio-row').length, stuck: window.ens.pagStats.stuck, pages: document.querySelectorAll('.paper').length }));
  eq([r.toc, r.bib, r.stuck], [130, 90, false], 'строки на месте, расчёт сошёлся');
  ok(r.pages >= 8, `листов: ${r.pages}`);
  eq(await p.evaluate(OVERFLOW), 0, 'ничего не выходит за поля');
  await p.evaluate(() => window.ens.run('view.pagesMulti'));
  await p.waitForTimeout(2500);
  eq(await p.evaluate(OVERFLOW), 0, '«Несколько страниц»');
  await p.evaluate(() => { const E = window.ens; E.run('view.pagesOne'); E.run('view.zoomReset'); const m = E.getMeta(); m.page = { ...m.page, cols: 2, colSpace: 35.4 }; E.loadDoc(E.view.state.doc, m, 'cols'); });
  await p.waitForTimeout(3000);
  eq(await p.evaluate(OVERFLOW), 0, 'две колонки');
  eq(await p.evaluate(() => window.ens.pagStats.stuck), false, 'расчёт сошёлся в колонках');
  await p.context().close();
});

await test('разрыв раздела на текущей странице: колонки с середины листа выровнены, текст после них — под ними; DOCX туда и обратно', async () => {
  const p = await longPage((s, P) => {
    const F = 'Съешь ещё этих мягких французских булок, да выпей же чаю. ';
    const A4 = { w: 595.3, h: 841.9, top: 56.7, bottom: 56.7, left: 85, right: 42.5 };
    return [
      ...Array.from({ length: 3 }, (_, i) => P(`Вступление ${i + 1}. ` + F.repeat(2))),
      s.nodes.section_break.create({ page: { ...A4, cols: 2, colSpace: 35.4, colSep: true }, cont: true }),
      ...Array.from({ length: 8 }, (_, i) => P(`Колонки ${i + 1}. ` + F.repeat(2))),
      s.nodes.section_break.create({ page: { ...A4 }, cont: true }),
      P('Заключение. ' + F),
    ];
  });
  await p.waitForTimeout(500);
  const measure = () => p.evaluate(() => {
    const E = window.ens, v = E.view;
    const rects = [];
    v.state.doc.forEach((n, off) => { const el = v.nodeDOM(off); if (el && n.isTextblock) { const r = [...el.getClientRects()]; const rg = document.createRange(); rg.selectNodeContents(el); const lines = [...rg.getClientRects()]; rects.push({ t: n.textContent.slice(0, 12), left: Math.round(Math.min(...lines.map((q) => q.left))), top: Math.min(...lines.map((q) => q.top)), bottom: Math.max(...lines.map((q) => q.bottom)), n: r.length }); } });
    return { rects, pages: document.querySelectorAll('.paper').length, stuck: E.pagStats.stuck, sep: document.querySelectorAll('.col-sep, .colsep').length };
  });
  const r = await measure();
  eq([r.pages, r.stuck], [1, false], 'всё на одном листе');
  const intro = r.rects.filter((x) => x.t.startsWith('Вступление')), cols = r.rects.filter((x) => x.t.startsWith('Колонки')), end = r.rects.find((x) => x.t.startsWith('Заключение'));
  const xs = [...new Set(cols.map((x) => x.left))].sort((a, b) => a - b);
  eq(xs.length, 2, `две колонки: ${xs}`);
  const col = xs.map((x) => cols.filter((c) => c.left === x));
  const introBottom = Math.max(...intro.map((x) => x.bottom));
  for (const c of col) ok(Math.abs(Math.min(...c.map((x) => x.top)) - introBottom) < 6, `колонка начинается под вступлением: ${Math.min(...c.map((x) => x.top)) - introBottom}`);
  const bottoms = col.map((c) => Math.max(...c.map((x) => x.bottom)));
  ok(Math.abs(bottoms[0] - bottoms[1]) < 60, `колонки выровнены: ${bottoms}`);
  ok(end.top >= Math.max(...bottoms) - 1 && end.top - Math.max(...bottoms) < 30, `заключение под колонками: ${end.top - Math.max(...bottoms)}`);
  const rt = await p.evaluate(() => {
    const E = window.ens, bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes), breaks = [];
    back.doc.forEach((n) => { if (n.type.name === 'section_break') breaks.push([n.attrs.cont, n.attrs.page.cols ?? 1]); });
    return { types: [...xml.matchAll(/<w:type w:val="(\w+)"\/>/g)].map((m) => m[1]), breaks, lossy: back.meta.lossy };
  });
  eq(rt, { types: ['nextPage', 'continuous', 'continuous'], breaks: [[true, 2], [true, 1]], lossy: [] }, 'круг DOCX');
  await p.context().close();
});

await test('разрыв раздела на текущей странице: длинные колонки идут на следующие листы; команда вставки', async () => {
  const p = await longPage((s, P) => {
    const F = 'Съешь ещё этих мягких французских булок, да выпей же чаю. ';
    const A4 = { w: 595.3, h: 841.9, top: 56.7, bottom: 56.7, left: 85, right: 42.5 };
    return [
      ...Array.from({ length: 4 }, (_, i) => P(`Вступление ${i + 1}. ` + F.repeat(2))),
      s.nodes.section_break.create({ page: { ...A4, cols: 2, colSpace: 35.4 }, cont: true }),
      ...Array.from({ length: 45 }, (_, i) => P(`Колонки ${i + 1}. ` + F.repeat(1 + (i % 4)))),
      s.nodes.section_break.create({ page: { ...A4 }, cont: true }),
      ...Array.from({ length: 3 }, (_, i) => P(`Заключение ${i + 1}. ` + F.repeat(2))),
    ];
  });
  await p.waitForTimeout(600);
  // Каждая строка колонок — в одной из двух колонок и внутри полей своего листа.
  const r = await p.evaluate(() => {
    const E = window.ens, v = E.view, boxes = E.pageBoxes(), papers = [...document.querySelectorAll('.paper')];
    const bad = [], used = new Set();
    v.state.doc.forEach((n, off) => {
      if (!n.isTextblock) return;
      const rg = document.createRange(); rg.selectNodeContents(v.nodeDOM(off));
      for (const q of rg.getClientRects()) {
        if (q.width < 2) continue;
        const i = papers.findIndex((el) => { const pr = el.getBoundingClientRect(); return q.top >= pr.top && q.bottom <= pr.bottom; });
        const b = boxes[i], pr = papers[i]?.getBoundingClientRect();
        const mid = (q.top + q.bottom) / 2;
        if (!b || mid < pr.top + b.eff.top * E.PX || mid > pr.bottom - b.eff.bottom * E.PX) { bad.push(['поле', n.textContent.slice(0, 10)]); continue; }
        if (!n.textContent.startsWith('Колонки')) continue;
        const x = q.left - pr.left - b.page.left * E.PX, half = (b.page.w - b.page.left - b.page.right) * E.PX / 2;
        const k = x < half ? 0 : 1;
        if (q.width > half || (k === 0 && x + q.width > half + 2)) bad.push(['колонка', n.textContent.slice(0, 10)]);
        used.add(i + ':' + k);
      }
    });
    return { bad: bad.slice(0, 5), used: [...used].sort() };
  });
  eq(r.bad, [], 'строки вне колонок и полей');
  eq(await p.evaluate(() => window.ens.pagStats.stuck), false, 'расчёт сошёлся');
  ok(r.used.includes('0:1') && r.used.includes('1:1'), `обе колонки на первом и втором листе: ${r.used}`);
  const overlap = await p.evaluate(() => {
    const v = window.ens.view, all = [];
    v.state.doc.forEach((n, off) => { if (!n.isTextblock) return; const rg = document.createRange(); rg.selectNodeContents(v.nodeDOM(off)); for (const q of rg.getClientRects()) if (q.width > 1) all.push({ t: n.textContent.slice(0, 11), left: q.left, right: q.right, top: q.top, bottom: q.bottom }); });
    const bad = [];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j]; if (a.t !== b.t && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4) bad.push([a.t, b.t, Math.round(a.top), Math.round(b.top), Math.round(a.left), Math.round(b.left)]); }
    return bad.slice(0, 4);
  });
  eq(overlap, [], 'строки не наезжают друг на друга');
  await p.evaluate(() => { const E = window.ens; E.loadDoc(E.schema.nodes.doc.create(null, [E.schema.nodes.paragraph.create(null, E.schema.text('Один'))]), E.getMeta(), 'x'); E.run('insert.sectionContinuous'); });
  eq(await p.evaluate(() => { const out = []; window.ens.view.state.doc.forEach((n) => out.push([n.type.name, n.attrs.cont ?? null])); return out; }), [['paragraph', null], ['section_break', true], ['paragraph', null]], 'вставка');
  await p.context().close();
});

await test('колонки: плавающий рисунок в абзаце второй колонки стоит по координатам листа', async () => {
  const p = await colPage(2);
  const r = await p.evaluate(async () => {
    const E = window.ens, v = E.view, s = E.schema;
    // Абзац, целиком стоящий во второй колонке первого листа.
    let pos = -1;
    v.state.doc.forEach((n, off) => { const st = v.nodeDOM(off).style; if (pos < 0 && st.left && parseFloat(st.left) > 100) pos = off; });
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const float = { mode: 'behind', hRel: 'page', hOff: 200, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] };
    v.dispatch(v.state.tr.insert(pos + 1, s.nodes.image.create({ src: png, width: 40, height: 40, float })));
    await new Promise((res) => setTimeout(res, 500));
    const img = document.querySelector('.ProseMirror img.fl-behind').getBoundingClientRect();
    const paper = document.querySelector('.paper').getBoundingClientRect();
    return { pos, dx: Math.round(img.left - paper.left), dy: Math.round(img.top - paper.top) };
  });
  ok(r.pos > 0, 'нет абзаца во второй колонке');
  ok(Math.abs(r.dx - 200) <= 2 && Math.abs(r.dy - 300) <= 2, `рисунок не на месте: ${JSON.stringify(r)}`);
  await p.context().close();
});

await test('колонки: печать в PDF — текст в две колонки, листов столько же', async () => {
  const p = await colPage(2);
  const sheets = await p.evaluate(() => window.ens.pageCount());
  await p.evaluate(() => window.ens.printPrepare());
  await p.waitForTimeout(200);
  await p.emulateMedia({ media: 'print' });
  const pdf = join(mkdtempSync(join(tmpdir(), 'ens-pdf-')), 'cols.pdf');
  await p.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
  const n = +/Pages:\s+(\d+)/.exec(execSync(`pdfinfo "${pdf}"`).toString())[1];
  eq(n, sheets, 'страниц в PDF');
  // Левая и правая половины первой страницы: в каждой — своя колонка (A4 — 595 пт в ширину).
  const half = (x) => execSync(`pdftotext -f 1 -l 1 -x ${x} -y 0 -W 297 -H 842 "${pdf}" -`).toString();
  const nums = (t) => [...t.matchAll(/Абзац (\d+)\./g)].map((m) => +m[1]);
  const L = nums(half(0)), R = nums(half(298));
  ok(L.includes(1) && R.length > 3 && Math.min(...R) > Math.max(...L), `левая колонка ${L}, правая ${R}`);
  await p.evaluate(() => window.ens.printRestore());
  await p.context().close();
});


// ---- Вид: несколько страниц ----
await test('вид: «Несколько страниц» — листы рядами, текст на своих листах, правка и печать', async () => {
  const p = await longPage((s, P) => Array.from({ length: 70 }, (_, i) => P(`Абзац ${i + 1}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(1 + (i % 5)))));
  await p.evaluate(COLS_JS);
  const pages = await p.evaluate(() => window.ens.pageCount());
  await p.click('.tab:has-text("Вид")');
  await p.click('#ribbon [data-command="view.multiPage"]');
  await p.waitForTimeout(500);
  const r = await p.evaluate(() => ({ boxes: window.ens.pageBoxes().map((b) => [Math.round(b.left ?? 0), Math.round(b.top)]), stuck: window.ens.pagStats.stuck }));
  ok(r.boxes.length === pages, `листов столько же: ${r.boxes.length} и ${pages}`);
  ok(r.boxes[1][0] > 500 && r.boxes[1][1] === r.boxes[0][1], `второй лист справа от первого: ${JSON.stringify(r.boxes)}`);
  eq(r.stuck, false, 'расчёт сошёлся');
  const c = await p.evaluate(() => window.__colBad());
  eq(c.bad, [], 'знаки вне полей своих листов');
  ok(c.used.includes('1:0') && c.used.includes('2:0'), `текст на листах 2 и 3: ${c.used}`);
  // Подложки на местах листов, лишней высоты под последним рядом нет.
  const geo = await p.evaluate(() => {
    const papers = [...document.querySelectorAll('.paper')], v = window.ens.view, b = window.ens.pageBoxes();
    const last = b.at(-1);
    return { left: papers[1].offsetLeft, tail: Math.round(v.dom.offsetHeight - (last.top + last.H)) };
  });
  ok(geo.left > 500, `подложка второго листа справа: ${geo.left}`);
  ok(geo.tail <= 2, `лишняя высота: ${geo.tail}`);
  // Щелчок и ввод на втором листе.
  const q = await p.evaluate(() => { const v = window.ens.view; let q = 0; v.state.doc.forEach((n, off) => { if (!q && n.textContent.startsWith('Абзац 30.')) q = off + 3; }); return q; });
  // Раскладка листов ещё может дорисовываться: ждём, пока место символа перестанет двигаться (без таймеров), и только потом щёлкаем.
  const coordsOf = () => p.evaluate((q) => { const c = window.ens.view.coordsAtPos(q, 1); return { x: c.left + 1, y: (c.top + c.bottom) / 2 }; }, q);
  let at = await coordsOf();
  for (let i = 0, same = 0; i < 100 && same < 3; i++) {
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const n = await coordsOf();
    same = n.x === at.x && n.y === at.y ? same + 1 : 0;
    at = n;
  }
  await p.mouse.click(at.x, at.y);
  // ProseMirror ставит выделение по щелчку не мгновенно: ждём (не больше 3 с), а не читаем сразу.
  await p.waitForFunction((q) => Math.abs(window.ens.view.state.selection.head - q) <= 1, q, { timeout: 3000 }).catch(() => {});
  ok(Math.abs((await p.evaluate(() => window.ens.view.state.selection.head)) - q) <= 1, 'курсор после щелчка');
  await p.keyboard.type('Ж');
  ok((await p.evaluate(() => window.ens.view.state.doc.textContent)).includes('АбЖзац 30') || (await p.evaluate(() => window.ens.view.state.doc.textContent)).includes('АбзЖац 30'), 'ввод на втором листе');
  // Мельче масштаб — больше листов в ряду.
  for (let i = 0; i < 3; i++) await p.evaluate(() => window.ens.run('view.zoomOut'));
  await p.waitForTimeout(400);
  const row = await p.evaluate(() => window.ens.pageBoxes().filter((b) => b.top === 0).length);
  ok(row >= 3, `при уменьшении масштаба в ряду листов: ${row}`);
  eq((await p.evaluate(() => window.__colBad())).bad, [], 'знаки на своих листах после смены масштаба');
  // Печать — столбиком, после печати снова рядами.
  await p.evaluate(() => window.ens.printPrepare());
  ok(await p.evaluate(() => window.ens.pageBoxes().every((b) => !b.left)), 'при печати листы столбиком');
  await p.evaluate(() => window.ens.printRestore());
  await p.waitForTimeout(300);
  ok(await p.evaluate(() => window.ens.pageBoxes()[1].left > 0), 'после печати снова рядами');
  // «Одна страница» и «По ширине»: листы столбиком, масштаб вписывает лист.
  await p.click('#ribbon [data-command="view.onePage"]');
  await p.waitForTimeout(400);
  const one = await p.evaluate(() => { const b = document.querySelector('.paper').getBoundingClientRect(), d = document.getElementById('desk').getBoundingClientRect(); return { h: b.height, dh: d.height, left: window.ens.pageBoxes()[1].left ?? 0 }; });
  ok(one.left === 0 && one.h <= one.dh && one.h > one.dh * 0.8, `одна страница: ${JSON.stringify(one)}`);
  await p.click('#ribbon [data-command="view.pageWidth"]');
  await p.waitForTimeout(400);
  const wid = await p.evaluate(() => { const b = document.querySelector('.paper').getBoundingClientRect(), d = document.getElementById('desk'); return { w: b.width, dw: d.clientWidth }; });
  ok(wid.w <= wid.dw && wid.w > wid.dw * 0.85, `по ширине: ${JSON.stringify(wid)}`);
  await p.context().close();
});

await test('вид: «Несколько страниц» с колонками и разделами разного размера', async () => {
  const p = await colPage(2, 70);
  await p.evaluate(() => {
    const E = window.ens, v = E.view, s = E.schema;
    const A4L = { w: 841.9, h: 595.3, top: 56.7, bottom: 56.7, left: 56.7, right: 56.7 };
    let pos = 0, k = 0; v.state.doc.forEach((n, off) => { if (k++ === 40) pos = off; });
    v.dispatch(v.state.tr.insert(pos, s.nodes.section_break.create({ page: A4L })));
  });
  await p.waitForTimeout(400);
  await p.evaluate(() => window.ens.run('view.multiPage'));
  await p.waitForTimeout(600);
  eq((await p.evaluate(() => window.__colBad())).bad, [], 'знаки вне колонок и полей');
  eq(await p.evaluate(() => window.ens.pagStats.stuck), false, 'расчёт сошёлся');
  await p.context().close();
});

// ---- Версии, журнал, защита от потерь ----
await test('версии: сохранение записывает версию и журнал, история едет внутри docx и читается обратно', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    E.loadDoc(s.nodes.doc.create(null, [P('Первый абзац'), P('Второй абзац')]), E.getMeta(), 'v');
    const b1 = E.buildDocx('v');
    const a = E.importDocx(b1);
    E.loadDoc(a.doc, a.meta, 'v', false, { raw: a.history, key: 'v.docx' });
    const v1 = E.hist().versions.length;
    const tr = E.view.state.tr.insertText(' (правка)', 13);
    E.view.dispatch(tr);
    const b2 = E.buildDocx('v');
    const c = E.importDocx(b2);
    const h = E.V.parse(c.history);
    return { v1, versions: h.versions.map((x) => x.kind), log: h.log.map((x) => [x.kind, x.ch.changed, x.ch.words]), size: b2.length };
  });
  ok(r.v1 >= 1, 'история прочитана из файла');
  eq(r.versions, ['save', 'save'], 'две версии «Сохранение»');
  eq(r.log.map((x) => x[0]), ['save', 'save'], 'две записи журнала');
  eq(r.log[1].slice(1), [1, 1], 'во втором сохранении изменён 1 абзац, +1 слово');
  await p.context().close();
});

await test('версии: docx с историей открывают python-docx и LibreOffice (customXml не мешает)', async () => {
  const p = await page();
  const bytes = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('Текст с историей'))]), E.getMeta(), 'v');
    return [...E.buildDocx('v')];
  });
  const f = join(mkdtempSync(join(tmpdir(), 'ens-hist-')), 'h.docx');
  writeFileSync(f, Buffer.from(bytes));
  const out = execSync(`python3 -c "from docx import Document; d=Document('${f}'); print(d.paragraphs[0].text)"`).toString().trim();
  eq(out, 'Текст с историей', 'python-docx читает файл');
  await p.context().close();
});

await test('версии: правка в другой программе замечается при открытии, прежнее состояние остаётся в истории', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    E.loadDoc(s.nodes.doc.create(null, [P('Договор, пункт 1'), P('Договор, пункт 2')]), E.getMeta(), 'd');
    const saved = E.buildDocx('d');
    const a = E.importDocx(saved);
    // «Другая программа» поменяла текст, но оставила историю в файле.
    const edited = s.nodes.doc.create(null, [P('Договор, пункт 1'), P('Договор, пункт 2 — изменён чужой программой')]);
    const foreign = E.exportDocx(edited, a.meta, 'd', a.history);
    const b = E.importDocx(foreign);
    E.loadDoc(b.doc, b.meta, 'd', false, { raw: b.history, key: 'd.docx' });
    return { kinds: E.hist().versions.map((v) => v.kind), log: E.hist().log.map((l) => l.kind), notice: document.getElementById('notice').textContent };
  });
  eq(r.kinds, ['save', 'outside'], 'версии: наше сохранение и состояние при открытии');
  eq(r.log, ['save', 'outside'], 'в журнале — правка в другой программе');
  ok(r.notice.includes('в другой программе'), r.notice);
  // Кнопка «Что изменилось» показывает разницу.
  await p.click('#notice button:has-text("Что изменилось")');
  await p.waitForSelector('.history-modal .diff');
  ok((await p.textContent('.history-modal .diff')).includes('изменён чужой программой'), 'в сравнении видна правка');
  await p.context().close();
});

await test('версии: окно истории — сравнение, возврат фрагмента и документа целиком, отмена', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    E.loadDoc(s.nodes.doc.create(null, [P('Пункт один'), P('Пункт два'), P('Пункт три')]), E.getMeta(), 'v');
    E.snap('named', 'Согласовано');
    const v = E.view, tr = v.state.tr;
    tr.insertText('ИЗМЕНЕНО ', v.state.doc.child(0).nodeSize + 1);
    v.dispatch(tr);
  });
  await p.waitForTimeout(700); // отдельный шаг отмены, а не продолжение набора
  await p.keyboard.press('Control+Alt+KeyH');
  await p.waitForSelector('.history-modal');
  ok((await p.textContent('.hist-list')).includes('«Согласовано»'), 'именная версия в списке');
  const diff = await p.textContent('.history-modal .diff');
  ok(diff.includes('ИЗМЕНЕНО'), 'изменение показано');
  await p.click('.diff-revert');
  await p.waitForFunction(() => !document.querySelector('.history-modal'));
  eq(await p.evaluate(() => window.ens.view.state.doc.child(1).textContent), 'Пункт два', 'фрагмент возвращён');
  await p.keyboard.press('Control+KeyZ');
  eq(await p.evaluate(() => window.ens.view.state.doc.child(1).textContent), 'ИЗМЕНЕНО Пункт два', 'отмена вернула правку');
  // Возврат всего документа.
  await p.keyboard.press('Control+Alt+KeyH');
  await p.waitForSelector('.history-modal');
  await p.click('.hist-row:has-text("Согласовано")');
  await p.click('button:has-text("Восстановить документ целиком")');
  eq(await p.evaluate(() => window.ens.view.state.doc.textContent), 'Пункт одинПункт дваПункт три', 'документ возвращён целиком');
  const kinds = await p.evaluate(() => window.ens.hist().versions.map((v) => v.kind));
  ok(kinds.includes('before'), `страховочная версия перед возвратом: ${kinds}`);
  await p.context().close();
});

await test('версии: «Заменить все» сначала записывает страховочную версию', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('кот и кот');
  await p.keyboard.press('Control+KeyH');
  await p.fill('#findbar input[type=text] >> nth=0', 'кот');
  await p.fill('#findbar input[type=text] >> nth=1', 'пёс');
  await p.click('#findbar button:has-text("Заменить все")');
  const v = await p.evaluate(() => window.ens.hist().versions.map((x) => [x.kind, x.label]));
  eq(v.length, 1, 'одна страховочная версия');
  eq(v[0][0], 'before', 'вид версии');
  await p.context().close();
});

await test('версии: история занимает место только под изменения (дедупликация блоков)', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const paras = Array.from({ length: 600 }, (_, i) => s.nodes.paragraph.create(null, s.text(`Абзац ${i}. ` + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(4))));
    E.loadDoc(s.nodes.doc.create(null, paras), E.getMeta(), 'big');
    E.snap('save');
    const one = E.V.serialize(E.hist()).length;
    for (let i = 0; i < 25; i++) {
      E.view.dispatch(E.view.state.tr.insertText('+', 3 + i));
      E.snap('auto');
    }
    return { one, many: E.V.serialize(E.hist()).length, versions: E.hist().versions.length };
  });
  ok(r.versions >= 20, `версий ${r.versions}`);
  ok(r.many < r.one * 1.6, `26 версий весят ${r.many}, одна — ${r.one}`);
  await p.context().close();
});

await test('защита: «Не сохранено N мин» и напоминание', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Несохранённая работа');
  ok((await p.textContent('#status-saved')).includes('несохранённые'), await p.textContent('#status-saved'));
  await p.evaluate(() => { window.ens.run('ver.reminder', '5'); });
  eq(await p.evaluate(() => JSON.parse(localStorage.getItem('ens-table.settings')).saveReminderMinutes), 5, 'настройка сохранена');
  await p.context().close();
});


// ---- Темы ----
await test('темы: те же, что в ENS-Table; лист меняет цвет на экране, печать остаётся белой', async () => {
  const p = await page();
  await p.evaluate(() => window.ens.run('view.theme'));
  await p.waitForSelector('.theme-list');
  const names = await p.$$eval('.theme-row b', (e) => e.map((x) => x.textContent.replace('✓ ', '')));
  for (const need of ['Классическая', 'Учительская', 'Транспорт']) ok(names.includes(need), `нет темы «${need}»: ${names}`);
  await p.click('.theme-row:has-text("Учительская")');
  eq(await p.evaluate(() => document.documentElement.dataset.theme), 'teacher', 'атрибут темы');
  eq(await p.evaluate(() => getComputedStyle(document.querySelector('.paper')).backgroundColor), 'rgb(255, 253, 246)', 'цвет листа на экране');
  await p.click('.modal button.primary');
  await p.emulateMedia({ media: 'print' });
  eq(await p.evaluate(() => getComputedStyle(document.querySelector('.paper')).backgroundColor), 'rgb(255, 255, 255)', 'в печати лист белый');
  await p.emulateMedia({ media: 'screen' });
  // Тема запоминается и общая с ENS-Table (настройка theme).
  eq(await p.evaluate(() => JSON.parse(localStorage.getItem('ens-table.settings')).theme), 'teacher', 'настройка сохранена');
  await p.context().close();
});


// ---- Многоуровневые списки ----
const listDoc = (s, scheme) => {
  const P = (t) => s.nodes.paragraph.create(null, s.text(t));
  const item = (t, ...kids) => s.nodes.list_item.create(null, [P(t), ...kids]);
  const ol = (items, attrs) => s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null, ...attrs }, items);
  return { P, item, ol, scheme };
};

await test('списки: схема «1.2.14.Б» — номера считаются по структуре и показываются', async () => {
  const p = await page();
  const labels = await p.evaluate(() => {
    const E = window.ens, s = E.schema, { P, item, ol } = ((s) => {
      const P = (t) => s.nodes.paragraph.create(null, s.text(t));
      const item = (t, ...k) => s.nodes.list_item.create(null, [P(t), ...k]);
      const ol = (items, a) => s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null, ...a }, items);
      return { P, item, ol };
    })(s);
    const scheme = E.PRESETS.find((x) => x.id === 'letters').scheme;
    // 1 → 1.1 → 1.2 → (13 пунктов третьего уровня, берём 14-й) → А, Б на четвёртом.
    const l3 = Array.from({ length: 14 }, (_, i) => item(`пункт ${i + 1}`, ...(i === 13 ? [ol([item('подпункт А'), item('подпункт Б')])] : [])));
    const doc = s.nodes.doc.create(null, [ol([item('Раздел', ol([item('Подраздел 1.1'), item('Подраздел 1.2', ol(l3))]))], { scheme })]);
    E.loadDoc(doc, E.getMeta(), 'l');
    return [...document.querySelectorAll('.ProseMirror .num')].map((e) => e.textContent);
  });
  eq(labels.slice(0, 3), ['1.', '1.1.', '1.2.'], 'начало');
  ok(labels.includes('1.2.14.'), `нет «1.2.14.»: ${labels.slice(-5)}`);
  eq(labels.slice(-2), ['1.2.14.А', '1.2.14.Б'], 'четвёртый уровень — буквы');
  await p.context().close();
});

await test('списки: схема и начальный номер доживают до docx и обратно; в Word-определении те же шаблоны', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const item = (t, ...k) => s.nodes.list_item.create(null, [P(t), ...k]);
    const ol = (items, a) => s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null, ...a }, items);
    const scheme = E.PRESETS.find((x) => x.id === 'gost').scheme;
    const doc = s.nodes.doc.create(null, [ol([item('Один', ol([item('Вложенный')])), item('Два')], { scheme, order: 3 })]);
    const back = E.importDocx(E.exportDocx(doc, E.getMeta(), 'x'));
    return { scheme: back.doc.firstChild.attrs.scheme, want: scheme, order: back.doc.firstChild.attrs.order };
  });
  // «Начать с 3» (order) пишется в начало первого уровня и читается обратно как начало схемы.
  eq(r.scheme, r.want.map((l, i) => (i === 0 ? { ...l, start: 3 } : l)), 'схема после круга docx (начало первого уровня = 3)');
  await p.context().close();
});

await test('списки: «Начать с…», «Продолжить нумерацию» и «Начать заново» не ломают соседей', async () => {
  const p = await page();
  const out = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const item = (t) => s.nodes.list_item.create(null, [P(t)]);
    const ol = (items) => s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null }, items);
    E.loadDoc(s.nodes.doc.create(null, [ol([item('a'), item('b'), item('c')]), P('вставка между списками'), ol([item('d'), item('e')])]), E.getMeta(), 'l');
    const nums = () => [...document.querySelectorAll('.ProseMirror .num')].map((e) => e.textContent);
    const before = nums();
    // Курсор во второй список и «Продолжить».
    const v = E.view; const pos = v.state.doc.child(0).nodeSize + v.state.doc.child(1).nodeSize + 3;
    v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(pos))));
    E.run('list.continue');
    const cont = nums();
    E.run('list.restart');
    return { before, cont, restart: nums() };
  });
  eq(out.before, ['1.', '2.', '3.', '1.', '2.'], 'сначала каждый список с единицы');
  eq(out.cont, ['1.', '2.', '3.', '4.', '5.'], 'продолжение нумерации');
  eq(out.restart, ['1.', '2.', '3.', '1.', '2.'], 'заново');
  await p.context().close();
});

await test('списки: ручные номера «1.», «1.1», «1.2.14.Б», «а)» превращаются в настоящий список с отменой', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const lines = ['Вступление без номера', '1. Общие положения', '1.1 Термины', '1.2 Сроки', '1.2.14 Основной пункт', '1.2.14.Б Особый случай', '2. Заключительные положения', 'Обычный абзац', '1. Другой список', 'а) первое', 'б) второе', '2026 год был непростым'];
    E.loadDoc(s.nodes.doc.create(null, lines.map(P)), E.getMeta(), 'm');
    E.view.dispatch(E.view.state.tr.setSelection(E.view.state.selection.constructor.atStart(E.view.state.doc)));
    E.run('list.fromManual');
    const d = E.view.state.doc;
    return { types: [...Array(d.childCount).keys()].map((i) => d.child(i).type.name), nums: [...document.querySelectorAll('.ProseMirror .num')].map((e) => e.textContent), text: d.textContent };
  });
  eq(r.types, ['paragraph', 'ordered_list', 'paragraph', 'ordered_list', 'paragraph'], 'абзацы с номерами собраны в списки, прочее не тронуто');
  ok(['1.', '1.1', '1.2', '1.2.14', '1.2.14.Б', '2.'].every((x) => r.nums.includes(x)), `номера: ${r.nums}`);
  ok(r.nums.includes('а)') && r.nums.includes('б)'), `буквенные пункты: ${r.nums}`);
  ok(!r.text.includes('1.1 Термины') && r.text.includes('Термины'), 'ручные номера из текста убраны');
  ok(r.text.includes('2026 год был непростым'), 'одиночное «2026 год» не принято за список');
  await p.keyboard.press('Control+KeyZ');
  ok((await p.evaluate(() => window.ens.view.state.doc.textContent)).includes('1.1 Термины'), 'отмена вернула ручные номера');
  await p.context().close();
});

await test('списки: настройка схемы в окне и готовые схемы из ленты; номер не уезжает на следующую страницу', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.click('.btn[data-command="list.ordered"]');
  await p.keyboard.type('Первый');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Второй');
  await p.selectOption('select[data-command="list.scheme"]', 'legal');
  await p.keyboard.press('Tab');
  await p.keyboard.type('Вложенный');
  const nums = await p.$$eval('.ProseMirror .num', (e) => e.map((x) => x.textContent));
  eq(nums, ['1.', '1.1.'], 'схема «1. 1.1.» применена: второй пункт вложен в первый');
  await p.selectOption('select[data-command="list.scheme"]', 'custom');
  await p.waitForSelector('.scheme-rows');
  ok((await p.textContent('.scheme-preview')).includes('1.2.14.'), 'образец в окне настройки');
  await p.click('.modal button.primary');
  // Длинный список через границу страницы: номер и текст пункта остаются на одной странице.
  const bad = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const items = Array.from({ length: 120 }, (_, i) => s.nodes.list_item.create(null, [P('Пункт ' + i + '. ' + 'Съешь ещё этих мягких французских булок, да выпей же чаю. '.repeat(2))]));
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null }, items)]), E.getMeta(), 'big');
    return new Promise((res) => setTimeout(() => {
      const v = E.view, g = E.geometry(), box = v.dom.getBoundingClientRect(), sc = box.width / v.dom.offsetWidth, out = [];
      document.querySelectorAll('.ProseMirror li.numbered').forEach((li) => {
        const num = li.querySelector('.num').getBoundingClientRect(), pr = li.querySelector('p').getBoundingClientRect();
        const pg = (y) => Math.floor((y - box.top) / sc / g.P);
        if (pg(num.top + 2) !== pg(pr.top + 2)) out.push(li.querySelector('.num').textContent);
      });
      res({ out, pages: E.pageCount() });
    }, 500));
  });
  ok(bad.pages >= 3, 'список занял несколько страниц');
  eq(bad.out, [], 'номер на одной странице с текстом пункта');
  await p.context().close();
});


// ---- Типограф, метки, фокус, поиск команд ----
const typoRun = (p, text, opts = {}) => p.evaluate(({ text, opts }) => {
  const E = window.ens, s = E.schema;
  E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text(text))]), E.getMeta(), 't');
  E.run('typo.apply');
  return E.view.state.doc.textContent;
}, { text, opts });

await test('типограф: кавычки, вложенные кавычки, тире, многоточие', async () => {
  const p = await page();
  const norm = (s) => s.replaceAll('\u00A0', ' ');
  eq(norm(await typoRun(p, 'Он сказал "привет" и ушёл')), 'Он сказал «привет» и ушёл', 'ёлочки');
  eq(norm(await typoRun(p, 'Компания "Рога и "Копыта" и К" открылась')), 'Компания «Рога и „Копыта“ и К» открылась', 'вложенные лапки');
  eq(await typoRun(p, 'слово - слово'), 'слово — слово', 'тире с неразрывным пробелом');
  eq(await typoRun(p, 'Ждём...'), 'Ждём…', 'многоточие');
  await p.context().close();
});

await test('типограф: неразрывные пробелы (предлоги, «г. Москва», «№ 5», единицы, инициалы, разряды, даты)', async () => {
  const p = await page();
  const r = await typoRun(p, 'Он живёт в лесу, г. Москва, № 5, весит 70 кг, А. С. Пушкин, 1 000 000 руб., 5 мая 2026 г. и т. д.');
  const NB = ' ';
  for (const need of [`в${NB}лесу`, `г.${NB}Москва`, `№${NB}5`, `70${NB}кг`, `А.${NB}С.${NB}Пушкин`, `1${NB}000${NB}000`, `5${NB}мая`, `2026${NB}г.`, `т.${NB}д.`]) ok(r.includes(need), `нет «${need.replaceAll(NB, '␣')}» в «${r.replaceAll(NB, '␣')}»`);
  await p.context().close();
});

await test('типограф: лишние пробелы, пробел после запятой; числа, адреса и ссылки не трогаются', async () => {
  const p = await page();
  eq((await typoRun(p, '  слово  ,слово ,слово.Слово  ')).replaceAll('\u00A0', ' '), 'слово, слово, слово. Слово', 'пробелы');
  eq((await typoRun(p, 'Цена 3,5 и 1,25; адрес https://ens.example/a,b почта a@b.ru')).replaceAll('\u00A0', ' '), 'Цена 3,5 и 1,25; адрес https://ens.example/a,b почта a@b.ru', 'числа и адреса целы');
  await p.context().close();
});

await test('исходник Р7: картинка-шапка во всю ширину листа стоит от края листа, таблица «Служебная записка» под ней видна', async () => {
  const p = await page();
  const arr = fixture('red-os7/Шаблон-СЗ-Р7.docx');
  await p.evaluate((arr) => { const E = window.ens; const a = E.importDocx(new Uint8Array(arr)); E.loadDoc(a.doc, a.meta, 'r7'); }, arr);
  await p.waitForTimeout(1500);
  const g = await p.evaluate(() => {
    const img = document.querySelector('img.fl');
    const paper = document.querySelector('#papers > *').getBoundingClientRect();
    const t = [...document.querySelectorAll('.ProseMirror table')].find((q) => q.textContent.includes('СЛУЖЕБНАЯ'));
    if (!img || !t) return null;
    const a = img.getBoundingClientRect(), b = t.getBoundingClientRect();
    return { left: a.left - paper.left, width: a.width, paper: paper.width, below: b.top - a.bottom };
  });
  ok(g && g.left < 3 && g.width > g.paper * 0.95, `картинка от левого края листа: ${JSON.stringify(g)}`);
  ok(g.below >= -2, `таблица ниже картинки, не под ней: ${g.below}`);
  // круг docx: картинка остаётся широкой с резервом места
  const r = await p.evaluate((arr) => { const E = window.ens; const a = E.importDocx(new Uint8Array(arr)); const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'r7')); let f = null; b.doc.descendants((n) => { if (n.type.name === 'image' && n.attrs.float && !f) f = n.attrs.float; }); return f; }, arr);
  ok(r && r.reserve === true && r.hOff < -80, `после круга docx: ${JSON.stringify(r)}`);
});

await test('типограф: форматирование сохраняется, ссылки не трогаются, один шаг отмены, страховочная версия', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const bold = s.text('"жирный" текст', [s.marks.strong.create()]);
    const link = s.text('"адрес"', [s.marks.link.create({ href: 'https://x.y' })]);
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Это '), bold, s.text(' и '), link])]), E.getMeta(), 't');
    E.run('typo.apply');
    const para = E.view.state.doc.firstChild;
    const parts = []; para.forEach((n) => parts.push([n.text, n.marks.map((m) => m.type.name).join('+')]));
    return { parts, versions: E.hist().versions.map((v) => v.kind) };
  });
  ok(r.parts.some(([t, m]) => t.includes('«жирный»') && m.includes('strong')), JSON.stringify(r.parts));
  ok(r.parts.some(([t, m]) => t === '"адрес"' && m.includes('link')), 'ссылка не изменена');
  ok(r.versions.includes('before'), 'страховочная версия');
  await p.keyboard.press('Control+KeyZ');
  ok((await p.evaluate(() => window.ens.view.state.doc.textContent)).includes('"жирный"'), 'отмена одним шагом');
  await p.context().close();
});

await test('типограф: кавычки при наборе («ёлочки» по контексту)', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Он сказал "привет "там" всем" и ушёл');
  eq(await p.evaluate(() => window.ens.view.state.doc.textContent), 'Он сказал «привет „там“ всем» и ушёл', 'кавычки при наборе');
  await p.context().close();
});

await test('метки: двойной щелчок на левом поле, Shift — зелёная, переход, список, в docx не попадают', async () => {
  const p = await longPage((s, P) => Array.from({ length: 30 }, (_, i) => P(`Абзац ${i + 1}`)));
  const pt = await p.evaluate(() => { const r = document.querySelectorAll('.ProseMirror p')[2].getBoundingClientRect(), s = document.getElementById('sheet').getBoundingClientRect(); return { x: s.left + 30, y: r.top + r.height / 2 }; });
  await p.mouse.dblclick(pt.x, pt.y);
  eq(await p.evaluate(() => window.ens.view.state.doc.child(2).attrs.flag), 'red', 'красная метка');
  await p.keyboard.down('Shift');
  const pt2 = await p.evaluate(() => { const r = document.querySelectorAll('.ProseMirror p')[5].getBoundingClientRect(), s = document.getElementById('sheet').getBoundingClientRect(); return { x: s.left + 30, y: r.top + r.height / 2 }; });
  await p.mouse.dblclick(pt2.x, pt2.y);
  await p.keyboard.up('Shift');
  eq(await p.evaluate(() => window.ens.view.state.doc.child(5).attrs.flag), 'green', 'зелёная метка');
  await p.evaluate(() => window.ens.view.dispatch(window.ens.view.state.tr.setSelection(window.ens.view.state.selection.constructor.atStart(window.ens.view.state.doc))));
  await p.keyboard.press('Control+Alt+ArrowDown');
  eq(await p.evaluate(() => window.ens.view.state.doc.resolve(window.ens.view.state.selection.from).parent.textContent), 'Абзац 3', 'к следующей метке');
  ok(await p.evaluate(() => getComputedStyle(document.querySelectorAll('.ProseMirror p')[2], '::after').backgroundColor !== 'rgba(0, 0, 0, 0)'), 'метка нарисована');
  const back = await p.evaluate(() => { const E = window.ens; return JSON.stringify(E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'x')).doc.toJSON()).includes('"flag":"'); });
  eq(back, false, 'метки не попадают в docx');
  await p.context().close();
});

await test('фокус абзаца: остальной текст затемняется', async () => {
  const p = await longPage((s, P) => Array.from({ length: 5 }, (_, i) => P(`Абзац ${i + 1}`)));
  await p.click('.ProseMirror p >> nth=1');
  await p.waitForFunction(() => window.ens.view.state.selection.from > 1);
  await p.keyboard.press('Control+Shift+KeyK');
  await p.waitForTimeout(300);
  const ops = await p.evaluate(() => [...document.querySelectorAll('.ProseMirror p')].map((e) => getComputedStyle(e).opacity));
  eq(ops.map((o) => +o < 0.9), [true, false, true, true, true], 'затемнены все, кроме текущего');
  await p.keyboard.press('Control+Shift+KeyK');
  await p.context().close();
});

await test('поиск команд Alt+Q: находит по-русски и с опечаткой, запускает', async () => {
  const p = await page();
  await p.keyboard.press('Alt+KeyQ');
  await p.keyboard.type('типограв');
  await p.waitForSelector('.search-results button');
  ok((await p.textContent('.search-results')).includes('Типограф'), await p.textContent('.search-results'));
  await p.keyboard.press('Escape');
  await p.keyboard.press('Alt+KeyQ');
  await p.keyboard.type('история верс');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.history-modal');
  await p.context().close();
});


// ---- Поиск и замена по оформлению ----
await test('поиск по оформлению: шрифт/кегль/Ж, замена только оформления и текста с оформлением', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const ts = (font, size) => s.marks.textStyle.create({ font, size });
    const P = (...r) => s.nodes.paragraph.create(null, r);
    E.loadDoc(s.nodes.doc.create(null, [
      P(s.text('Обычный '), s.text('Арий', [ts('Arial', 14)]), s.text(' и '), s.text('жирный', [s.marks.strong.create()])),
      P(s.text('Арий', [ts('Arial', 14), s.marks.strong.create()]), s.text(' Арий')),
    ]), E.getMeta(), 'fmt');
  });
  await p.keyboard.press('Control+KeyH');
  await p.click('.findbar button:has-text("Формат")');
  const st = () => p.evaluate(() => { const s = window.ens.findState(); return s.matches.length; });
  await p.fill('.fmtbox .fmtrow:nth-child(1) input[type=text]', 'Arial');
  await p.waitForTimeout(100);
  eq(await st(), 2, 'Arial: два участка');
  await p.fill('.fmtbox .fmtrow:nth-child(1) input[type=number]', '14');
  await p.check('.fmtbox .fmtrow:nth-child(1) label:has-text("Ж") input');
  await p.waitForTimeout(100);
  eq(await st(), 1, 'Arial 14 жирный: один');
  await p.uncheck('.fmtbox .fmtrow:nth-child(1) label:has-text("Ж") input');
  await p.fill('.findbar input[placeholder="Найти"]', 'Арий');
  await p.waitForTimeout(100);
  eq(await st(), 2, 'текст «Арий» + Arial 14: два');
  // замена только оформления: Arial 14 → Verdana, жирный
  await p.fill('.fmtbox .fmtrow:nth-child(2) input[type=text]', 'Verdana');
  await p.check('.fmtbox .fmtrow:nth-child(2) label:has-text("Ж") input');
  await p.click('.findbar button:has-text("Заменить все")');
  await p.waitForTimeout(150);
  const r = await p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.isText) out.push([n.text, n.marks.map((m) => m.type.name + (m.attrs.font ? ':' + m.attrs.font : '')).sort().join(',')]); }); return out; });
  ok(r.filter((x) => x[1].includes('Verdana') && x[1].includes('strong')).map((x) => x[0]).join('|') === 'Арий|Арий', `после замены: ${JSON.stringify(r)}`);
  ok(r.some((x) => x[0] === ' Арий' && !x[1].includes('strong')), 'не найденное не тронуто');
});

// ---- По-русски: сумма прописью, ФИО по падежам ----
await test('сумма прописью и ФИО по падежам: окна вставляют текст', async () => {
  const p = await page();
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null)]), E.getMeta(), 'ru'); });
  await p.evaluate(() => window.ens.run('insert.sumWords'));
  await p.fill('.modal input[type=text]', '12 345,67');
  const out = await p.textContent('.ru-out');
  eq(out, 'Двенадцать тысяч триста сорок пять рублей 67 копеек', 'сумма');
  await p.click('.modal button.primary');
  eq(await p.evaluate(() => window.ens.view.state.doc.textContent), 'Двенадцать тысяч триста сорок пять рублей 67 копеек', 'вставлено');
  await p.evaluate(() => window.ens.run('insert.nameCases'));
  await p.fill('input[placeholder="Иванов Иван Иванович"]', 'Петрова Анна Сергеевна');
  await p.fill('input[placeholder^="Должность"]', 'Генеральный директор');
  const rows = await p.$$eval('.ru-case', (e) => e.map((x) => x.textContent));
  ok(rows[2].includes('Генеральному директору Петровой Анне Сергеевне'), `дательный: ${rows[2]}`);
  await p.click('.ru-case:nth-child(2)');
  const fin = await p.evaluate(() => window.ens.view.state.doc.textContent);
  ok(fin.endsWith('Генерального директора Петровой Анны Сергеевны'), `вставлен родительный: ${fin}`);
});

await test('срок в рабочих днях: расчёт, поправки, вставка даты', async () => {
  const p = await page();
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null)]), E.getMeta(), 'dl'); });
  await p.evaluate(() => window.ens.run('insert.deadline'));
  await p.fill('.modal input[type=date]', '2026-03-02'); // понедельник
  await p.fill('.modal input[type=number]', '5');
  let out = await p.textContent('.ru-out');
  ok(out.includes('«10» марта 2026 г.') && out.includes('вторник'), `5 рабочих дней с 02.03.2026 (8 марта — воскресенье, выходной переносится на пн 9-е): ${out}`);
  await p.fill('.modal textarea', '=2026-03-07');
  out = await p.textContent('.ru-out');
  ok(out.includes('«07» марта') && out.includes('суббота'), `рабочая суббота 7 марта: ${out}`);
  await p.click('.modal button.primary');
  eq(await p.evaluate(() => window.ens.view.state.doc.textContent), '«07» марта 2026 г.', 'вставлена дата');
});

await test('мастер документов: приказ по ГОСТ, номер из журнала, второй номер растёт', async () => {
  const p = await page();
  await p.evaluate(() => localStorage.removeItem('ens-text.journal'));
  const make = async (subject) => {
    await p.evaluate(() => window.ens.run('file.wizard'));
    await p.waitForTimeout(100);
    const unsaved = await p.$('.modal button.danger'); // «Не сохранять», если в документе есть несохранённое
    if (unsaved) await unsaved.click();
    await p.selectOption('.modal select', 'order');
    await p.fill('.wiz-form textarea >> nth=0', 'ООО «Ромашка»');
    await p.fill('input[placeholder^="О назначении"]', subject);
    await p.fill('.wiz-form textarea >> nth=2', 'Назначить Иванова И. И.\nУтвердить инструкцию');
    await p.fill('input[placeholder="И. И. Иванов"]', 'А. А. Петров');
    await p.fill('input[placeholder="Директор"]', 'Директор');
    await p.click('.modal button.primary');
    await p.waitForTimeout(300);
  };
  await make('О назначении ответственного');
  const r = await p.evaluate(() => { const E = window.ens, d = E.view.state.doc, m = E.getMeta(); return { text: d.textContent, left: m.page.left, size: m.defaults.size, hdr: JSON.stringify(m.hf.header).includes('field'), diff: m.hf.differentFirst, j: JSON.parse(localStorage.getItem('ens-text.journal')).entries.map((e) => e.label) }; });
  ok(r.text.includes('ПРИКАЗ') && r.text.includes('№ 1') && r.text.includes('1. Назначить Иванова') && r.text.includes('3. Контроль за исполнением') && r.text.includes('ПРИКАЗЫВАЮ'), `текст приказа: ${r.text}`);
  ok(Math.abs(r.left - 56.7) < 0.1 && r.size === 14 && r.hdr && r.diff, 'поля, шрифт, номер страницы');
  eq(r.j, ['1'], 'журнал');
  await make('Второй');
  eq(await p.evaluate(() => JSON.parse(localStorage.getItem('ens-text.journal')).entries.map((e) => e.label).join(',')), '1,2', 'номер вырос');
  // документ проходит проверку по ГОСТ без замечаний к полям и шрифту
  await p.evaluate(() => window.ens.run('review.check'));
  await p.waitForSelector('.check-row');
  await p.selectOption('.check-modal select', 'gost7097');
  const bad = await p.$$eval('.check-row.bad .check-text > div:first-child', (e) => e.map((x) => x.textContent));
  ok(!bad.some((x) => /Поля|Шрифт|Номера страниц/.test(x)), `замечания к приказу: ${bad.join(' | ')}`);
});

await test('совместимость с Word: шрифт без аналога, широкая таблица, дробный кегль, потери', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, m = E.getMeta();
    const ts = (font, size) => s.marks.textStyle.create({ font, size });
    const P = (...r) => s.nodes.paragraph.create(null, r);
    const cell = (w) => s.nodes.table_cell.create({ colwidth: [w] }, P(s.text('x')));
    const table = s.nodes.table.create(null, [s.nodes.table_row.create(null, [cell(500), cell(500)])]);
    m.lossy = ['сноски: 2'];
    E.loadDoc(s.nodes.doc.create(null, [P(s.text('Inter', [ts('Inter', 11.3)])), P(s.text('Arial', [ts('Arial', 12)])), table, P()]), m, 'cmp');
  });
  await p.evaluate(() => window.ens.run('review.compat'));
  await p.waitForSelector('.cmp-row');
  const titles = await p.$$eval('.cmp-row .cmp-title', (e) => e.map((x) => x.textContent));
  const has = (re) => titles.some((x) => re.test(x));
  ok(has(/Шрифт «Inter»/) && !has(/Шрифт «Arial»/), `шрифты: ${titles.join(' | ')}`);
  ok(has(/Таблица шире/) && has(/Дробный кегль/) && has(/Не перенесено/) && has(/насчитал страниц/), `остальное: ${titles.join(' | ')}`);
  await p.click('.cmp-row:has-text("Шрифт «Inter»") button');
  await p.waitForTimeout(100);
  ok(await p.evaluate(() => document.getElementById('dialog').hidden), 'окно закрылось после «Показать»');
  // чистый документ — без предупреждений
  await p.evaluate(() => { const E = window.ens, s = E.schema; const m = E.getMeta(); m.lossy = []; E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('Просто текст'))]), m, 'clean'); });
  await p.evaluate(() => window.ens.run('review.compat'));
  await p.waitForSelector('.cmp-verdict.ok');
});

await test('читаемость: время, длинные предложения, повторы, канцеляризмы; ночной лист не трогает печать', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    E.loadDoc(s.nodes.doc.create(null, [
      P('В целях осуществления контроля данный отдел производит проверку документов. Директор И. И. Иванов, г. Москва, подписал приказ.'),
      P('Длинное ' + 'слово '.repeat(35) + 'конец.'),
    ]), E.getMeta(), 'rd');
  });
  await p.evaluate(() => window.ens.run('review.readability'));
  await p.waitForSelector('.rd-row');
  const kinds = await p.$$eval('.rd-row .rd-kind', (e) => e.map((x) => x.textContent));
  ok(kinds.includes('Канцеляризм') && kinds.includes('Длинное предложение') && kinds.includes('Повтор слова'), `замечания: ${kinds.join(', ')}`);
  const stats = await p.$$eval('.rd-stat .rd-lab', (e) => e.map((x) => x.textContent));
  ok(stats.includes('слов') && stats.includes('индекс Флеша'), 'показатели');
  await p.click('.rd-row:has(.rd-kind.clerical) button');
  const selText = await p.evaluate(() => { const st = window.ens.view.state; return st.doc.textBetween(st.selection.from, st.selection.to); });
  ok(/целях|данный|производит/i.test(selText), `«Показать» выделяет канцеляризм: «${selText}»`);
  // ночной лист: тёмный лист на экране, в печати белый
  await p.evaluate(() => window.ens.run('view.night'));
  const bg = await p.$eval('.paper', (e) => getComputedStyle(e).backgroundColor);
  ok(bg !== 'rgb(255, 255, 255)', `лист тёмный: ${bg}`);
  await p.emulateMedia({ media: 'print' });
  const printBg = await p.$eval('.paper', (e) => getComputedStyle(e).backgroundColor);
  await p.emulateMedia({ media: 'screen' });
  eq(printBg, 'rgb(255, 255, 255)', 'в печати лист белый');
  await p.evaluate(() => window.ens.run('view.night'));
});

await test('шаблоны: готовые создаются, «мой шаблон» сохраняется локально и открывается; свой профиль ГОСТ', async () => {
  const p = await page();
  const dismissUnsaved = async () => { await p.waitForTimeout(100); const d = await p.$('.modal button.danger'); if (d) await d.click(); };
  await p.evaluate(() => window.ens.run('file.templates'));
  await dismissUnsaved();
  await p.waitForSelector('.tpl-row');
  const titles = await p.$$eval('.tpl-title', (e) => e.map((x) => x.textContent));
  for (const need of ['Письмо', 'Приказ', 'Акт', 'Протокол', 'Служебная записка', 'Заявление', 'Доверенность (простая)', 'Отчёт о НИР (ГОСТ 7.32)']) ok(titles.includes(need), `нет шаблона «${need}»: ${titles.join(' | ')}`);
  await p.click('.tpl-row:has-text("Служебная записка") button.primary');
  await p.waitForTimeout(300);
  const memo = await p.evaluate(() => window.ens.view.state.doc.textContent);
  ok(memo.includes('СЛУЖЕБНАЯ ЗАПИСКА') && memo.includes('[Наименование организации]'), `служебная записка: ${memo.slice(0, 80)}`);
  // мой шаблон: сохраняем текущий документ, очищаем документ, создаём из шаблона
  await p.evaluate(() => window.ens.run('file.saveTemplate'));
  await p.fill('.modal input[type=text]', 'Моя записка');
  await p.click('.modal button.primary');
  await p.waitForTimeout(300);
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('другое'))]), E.getMeta(), 'x'); });
  await p.evaluate(() => window.ens.run('file.templates'));
  await dismissUnsaved();
  await p.click('.rd-tabs button[data-tab=mine]');
  await p.waitForSelector('.tpl-row:has-text("Моя записка")');
  const note = await p.textContent('.tpl-list p');
  ok(note.includes('только на этом компьютере'), 'пояснение про локальное хранение');
  await p.click('.tpl-row:has-text("Моя записка") button.primary');
  await p.waitForTimeout(400);
  ok((await p.evaluate(() => window.ens.view.state.doc.textContent)).includes('СЛУЖЕБНАЯ ЗАПИСКА'), 'мой шаблон открылся');
  // удаление
  await p.evaluate(() => window.ens.run('file.templates'));
  await dismissUnsaved();
  await p.click('.rd-tabs button[data-tab=mine]');
  await p.click('.tpl-row:has-text("Моя записка") button:has-text("Удалить")');
  await p.waitForTimeout(300);
  eq(await p.$$eval('.tpl-row', (e) => e.length), 0, 'шаблон удалён');
  await p.keyboard.press('Escape');
  // свой профиль
  await p.evaluate(() => window.ens.run('review.check'));
  await p.waitForSelector('.check-modal');
  await p.click('.check-modal button:has-text("Изменить свой профиль")');
  await p.fill('.prof-margins input >> nth=0', '25');
  await p.fill('.modal textarea >> nth=0', 'Arial: 11-12');
  await p.click('.modal button.primary:has-text("Сохранить")');
  await p.waitForTimeout(200);
  const opts = await p.$$eval('.check-modal select option', (o) => o.map((x) => x.textContent));
  ok(opts.some((x) => x.includes('Свой профиль')), `свой профиль в списке: ${opts.join(' | ')}`);
  ok(await p.evaluate(() => JSON.parse(localStorage.getItem('ens-text.profile.custom')).margins.left === 25), 'поле сохранено');
  await p.evaluate(() => localStorage.removeItem('ens-text.profile.custom'));
});

await test('рисунок с обрезкой: srcRect читается и пишется, показывается обрезанным; длинное предупреждение переносится', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
    const img = s.nodes.image.create({ src: png, width: 100, height: 60, crop: [0.1, 0.2, 0.3, 0.1] });
    const doc = s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [img, s.text(' текст')])]);
    const bytes = E.exportDocx(doc, E.getMeta(), 'crop');
    const back = E.importDocx(bytes);
    const crop = back.doc.firstChild.firstChild.attrs.crop;
    const m = E.getMeta(); m.lossy = ['обтекание изображений (изображения стали строчными)', 'разделы (разрывы разделов стали обычными)', 'очень длинное пояснение '.repeat(12)];
    E.loadDoc(back.doc, m, 'crop');
    return { crop };
  });
  ok(r.crop && Math.abs(r.crop[0] - 0.1) < 1e-4 && Math.abs(r.crop[1] - 0.2) < 1e-4 && Math.abs(r.crop[2] - 0.3) < 1e-4 && Math.abs(r.crop[3] - 0.1) < 1e-4, `обрезка в docx: ${JSON.stringify(r.crop)}`);
  const style = await p.$eval('.ProseMirror img[data-crop]', (e) => e.getAttribute('style'));
  ok(/object-view-box:\s*inset\(20(\.0+)?% 30(\.0+)?% 10(\.0+)?% 10(\.0+)?%\)/.test(style), `стиль: ${style}`);
  const h = await p.$eval('.notice span', (e) => e.getBoundingClientRect().height);
  ok(h > 30, `предупреждение переносится по строкам (высота ${h})`);
});

await test('разделы: книжная — альбомная — книжная; листы разного размера, docx туда и обратно', async () => {
  const p = await page();
  const r = await p.evaluate(async () => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const land = { ...E.getMeta().page, w: E.getMeta().page.h, h: E.getMeta().page.w };
    const m = E.getMeta();
    const doc = s.nodes.doc.create(null, [P('Книжная 1'), P('Книжная 1б'), s.nodes.section_break.create({ page: land }), P('Альбомная 2'), s.nodes.section_break.create({ page: { ...m.page } }), P('Книжная 3')]);
    E.loadDoc(doc, m, 'sect');
    await new Promise((r) => setTimeout(r, 400));
    const boxes = E.pageBoxes().map((b) => ({ top: Math.round(b.top), W: Math.round(b.W), H: Math.round(b.H) }));
    const papers = [...document.querySelectorAll('.paper')].map((e) => ({ w: Math.round(e.getBoundingClientRect().width), left: Math.round(e.offsetLeft) }));
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'sect');
    const back = E.importDocx(bytes);
    const kinds = []; back.doc.forEach((n) => kinds.push(n.type.name + (n.type.name === 'section_break' ? (n.attrs.page.w > n.attrs.page.h ? ':land' : ':port') : '')));
    return { boxes, papers, kinds, lossy: back.meta.lossy, count: E.view.state.doc.childCount };
  });
  eq(r.boxes.length, 3, `три листа: ${JSON.stringify(r.boxes)}`);
  ok(r.boxes[0].W < r.boxes[0].H && r.boxes[1].W > r.boxes[1].H && r.boxes[2].W < r.boxes[2].H, `ориентации: ${JSON.stringify(r.boxes)}`);
  ok(r.boxes[1].top > r.boxes[0].top + r.boxes[0].H && r.boxes[2].top > r.boxes[1].top + r.boxes[1].H, 'листы идут друг за другом без наложения');
  ok(r.papers.length === 3 && r.papers[1].w > r.papers[0].w, `подложки разной ширины: ${JSON.stringify(r.papers)}`);
  eq(r.kinds.join(','), 'paragraph,paragraph,section_break:land,paragraph,section_break:port,paragraph', 'разделы после docx');
  eq(r.lossy.filter((x) => /раздел/.test(x)), [], 'о разделах не предупреждает');
});

await test('разделы из настоящего docx (python-docx): три листа, ориентации сохраняются при записи', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'sections.docx'));
  await p.waitForFunction(() => window.ens.pageBoxes().length === 3, null, { timeout: 5000 });
  const o = await p.evaluate(() => window.ens.pageBoxes().map((b) => (b.W > b.H ? 'land' : 'port')).join(','));
  eq(o, 'port,land,port', 'ориентации листов');
  eq(await p.evaluate(() => window.ens.getMeta().lossy.filter((x) => /раздел/.test(x))), [], 'без предупреждений о разделах');
  const bytes = await p.evaluate(() => [...window.ens.exportDocx(window.ens.view.state.doc, window.ens.getMeta(), 'x')]);
  const tmp = mkdtempSync(join(tmpdir(), 'ens-sect-'));
  writeFileSync(join(tmp, 's.docx'), Buffer.from(bytes));
  const out = execSync(`python3 -c "from docx import Document; d=Document('${tmp}/s.docx'); print(','.join('land' if s.page_width>s.page_height else 'port' for s in d.sections))"`).toString().trim();
  eq(out, 'port,land,port', 'python-docx видит три раздела с теми же ориентациями');
});

await test('плавающие рисунки: логотип в колонтитуле «за текстом» от страницы, обтекание в тексте, запись обратно', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'floats.docx'));
  await p.waitForSelector('.paper .hf img.fl-behind', { timeout: 5000 });
  await p.waitForTimeout(300);
  const r = await p.evaluate(() => {
    const paper = document.querySelector('.paper');
    const img = paper.querySelector('.hf img.fl-behind');
    const pr = paper.getBoundingClientRect(), ir = img.getBoundingClientRect();
    const hf = paper.querySelector('.hf');
    const body = document.querySelector('.ProseMirror img.fl-wrap');
    return {
      dx: Math.round(ir.left - pr.left), dy: Math.round(ir.top - pr.top), hfH: hf.offsetHeight, w: Math.round(ir.width), pos: getComputedStyle(img).position,
      wrap: body ? getComputedStyle(body).float : null, lossy: window.ens.getMeta().lossy, effTop: Math.round(window.ens.effPage().top),
    };
  });
  ok(Math.abs(r.dx - 76) <= 2 && Math.abs(r.dy - 38) <= 2, `логотип от угла страницы 76×38 px: ${r.dx}×${r.dy}`);
  ok(r.hfH < 40, `колонтитул не раздут логотипом: высота ${r.hfH}`);
  ok(r.w > 200, `логотип 6 см (≈227 px): ${r.w}`);
  eq(r.wrap, 'left', 'картинка в тексте обтекается слева');
  eq(r.lossy.filter((x) => /обтекание/.test(x)), [], 'об обтекании не предупреждает');
  const back = await p.evaluate(() => {
    const E = window.ens;
    const b = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'f'));
    let f = null; b.doc.descendants((n) => { if (n.type.name === 'image' && n.attrs.float) f = n.attrs.float; });
    const hdr = JSON.stringify(b.meta.hf.header);
    return { f, hdr: hdr.includes('"mode":"behind"') };
  });
  ok(back.f && back.f.mode === 'wrap' && back.f.side === 'left' && back.hdr, `после записи и чтения: ${JSON.stringify(back)}`);
});

await test('обтекание «сверху и снизу»: картинка встаёт по координатам, текст идёт под ней, предупреждения о потере нет, в docx остаётся wrapTopAndBottom', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const flo = (doc) => { const out = []; doc.descendants((n) => { if (n.type.name === 'image' && n.attrs.float?.reserve) out.push(true); }); return out.length; };
    const bytes = E.exportDocx(a.doc, a.meta, 'demo');
    const b = E.importDocx(bytes);
    return { n: flo(a.doc), again: flo(b.doc), lossy: a.meta.lossy.filter((x) => /сверху и снизу/.test(x)) };
  }, arr);
  ok(r.n >= 1, `картинки «сверху и снизу» читаются как плавающие: ${r.n}`);
  eq(r.lossy, [], 'в плашке потерь про «сверху и снизу» ничего нет');
  eq(r.again, r.n, 'после круга docx их столько же');
});

await test('обтекание рисунка из ленты: в тексте, за текстом, слева; запись в docx', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
    const img = s.nodes.image.create({ src: png, width: 80, height: 80 });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), img, s.text(' ещё текст')])]), E.getMeta(), 'wrap');
    const { NodeSelection } = E.pm;
    E.view.dispatch(E.view.state.tr.setSelection(NodeSelection.create(E.view.state.doc, 7)));
  });
  await p.click('#tabs .tab:has-text("Макет")');
  await p.waitForTimeout(100);
  await p.selectOption('select[data-command="image.wrap"]', 'behind');
  await p.waitForTimeout(300);
  eq(await p.$eval('.ProseMirror img[data-crop], .ProseMirror img.fl-behind', (e) => getComputedStyle(e).position), 'absolute', 'за текстом — вне строки');
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, 7))); });
  await p.selectOption('select[data-command="image.wrap"]', 'left');
  await p.waitForTimeout(200);
  eq(await p.$eval('.ProseMirror img.fl-wrap', (e) => getComputedStyle(e).float), 'left', 'слева с обтеканием');
  const xml = await p.evaluate(() => { const E = window.ens; const b = E.exportDocx(E.view.state.doc, E.getMeta(), 'w'); return new TextDecoder().decode(E.unzip(b)['word/document.xml']); });
  ok(xml.includes('<wp:anchor') && xml.includes('wrapSquare'), 'в docx записан якорь с обтеканием');
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, 7))); });
  await p.selectOption('select[data-command="image.wrap"]', 'inline');
  await p.waitForTimeout(200);
  eq(await p.$$eval('.ProseMirror img.fl', (e) => e.length), 0, 'снова в тексте');
});

await test('рисунки: ручки размера мышью, обрезка, окно «Формат», подпись, перетаскивание плавающего', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  const setup = (float) => p.evaluate(({ png, float }) => {
    const E = window.ens, s = E.schema;
    const img = s.nodes.image.create({ src: png, width: 120, height: 80, float });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Строка '), img, s.text(' текста')]), s.nodes.paragraph.create(null, s.text('Вторая строка'))]), E.getMeta(), 'img');
  }, { png: PNG, float });
  const attrs = () => p.evaluate(() => { let a = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') a = n.attrs; }); return a; });
  await setup(null);
  await p.waitForTimeout(300);
  // щелчок выделяет рисунок, появляются ручки
  const box = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox();
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await p.waitForSelector('.img-ov:not([hidden]) .img-h-se');
  // угловая ручка сохраняет пропорции
  const se = await (await p.$('.img-h-se')).boundingBox();
  await p.mouse.move(se.x + 4, se.y + 4);
  await p.mouse.down();
  await p.mouse.move(se.x + 64, se.y + 14, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  let a = await attrs();
  ok(a.width > 160 && Math.abs(a.width / a.height - 1.5) < 0.05, `угол: размер ${a.width}×${a.height}, пропорции 3:2`);
  // боковая ручка меняет только ширину
  const e = await (await p.$('.img-h-e')).boundingBox();
  await p.mouse.move(e.x + 4, e.y + 4);
  await p.mouse.down();
  await p.mouse.move(e.x + 44, e.y + 4, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  const a2 = await attrs();
  ok(a2.width > a.width + 30 && a2.height === a.height, `край: ширина ${a.width}→${a2.width}, высота ${a2.height}`);
  // обрезка слева
  await p.evaluate(() => window.ens.run('image.crop'));
  const w = await (await p.$('.img-h-w')).boundingBox();
  await p.mouse.move(w.x + 4, w.y + 4);
  await p.mouse.down();
  await p.mouse.move(w.x + 44, w.y + 4, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  const a3 = await attrs();
  ok(a3.crop && a3.crop[0] > 0.1 && a3.width < a2.width - 30, `обрезка: ${JSON.stringify(a3.crop)}, ширина ${a3.width}`);
  await p.evaluate(() => window.ens.run('image.crop'));
  await p.evaluate(() => window.ens.run('image.cropReset'));
  await p.waitForTimeout(100);
  eq((await attrs()).crop, null, 'обрезка убрана');
  // окно «Формат рисунка»: ширина 5 см с сохранением пропорций
  await p.evaluate(() => window.ens.run('image.format'));
  await p.waitForSelector('.modal');
  await p.fill('.modal .dlg-row:has-text("Ширина") input[type=text]', '5');
  await p.click('.modal button.primary');
  await p.waitForTimeout(200);
  a = await attrs();
  ok(Math.abs(a.width - 189) <= 2, `5 см ≈ 189 px: ${a.width}`);
  // подпись
  await p.evaluate(() => window.ens.run('image.caption'));
  ok((await p.evaluate(() => window.ens.view.state.doc.textContent)).includes('Рисунок 1 — '), 'подпись добавлена');
  // плавающий рисунок: Alt+щелчок выбирает, перетаскивание меняет положение
  await setup({ mode: 'behind', hRel: 'page', hOff: 200, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] });
  await p.waitForTimeout(400);
  const fb = await (await p.$('.ProseMirror img.fl-behind')).boundingBox();
  await p.keyboard.down('Alt');
  await p.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await p.keyboard.up('Alt');
  await p.waitForSelector('.img-ov.abs:not([hidden])');
  const body = await (await p.$('.img-ov-body')).boundingBox();
  const before = await attrs();
  await p.mouse.move(body.x + 20, body.y + 20);
  await p.mouse.down();
  await p.mouse.move(body.x + 80, body.y + 50, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  const moved = await attrs();
  ok(moved.float.hOff - before.float.hOff >= 50 && moved.float.vOff - before.float.vOff >= 25, `перетащили: ${before.float.hOff},${before.float.vOff} → ${moved.float.hOff},${moved.float.vOff}`);
  await p.evaluate(() => window.ens.run('image.align'));
});

await test('линейки: поля клавиатурой меняются только в текущем разделе и сохраняются в DOCX', async () => {
  const p = await page();
  await p.waitForSelector('#hr-inner .rm[role=slider][aria-valuenow]');
  await p.waitForSelector('#vr-inner .rm[role=slider][aria-valuenow]');
  const left = p.locator('#hr-inner .rm[aria-label="Левое поле"]');
  const right = p.locator('#hr-inner .rm[aria-label="Правое поле"]');
  const top = p.locator('#vr-inner .rm[aria-label="Верхнее поле"]');
  const bottom = p.locator('#vr-inner .rm[aria-label="Нижнее поле"]');
  const initial = await p.evaluate(() => ({ ...window.ens.getMeta().page }));
  await left.focus(); await left.press('ArrowRight');
  await right.focus(); await right.press('Shift+ArrowLeft');
  await top.focus(); await top.press('ArrowDown');
  await bottom.focus(); await bottom.press('ArrowUp');
  const first = await p.evaluate(() => ({ ...window.ens.getMeta().page }));
  const MM = 72 / 25.4; // шаг клавиш: 1 мм, с Shift — 5 мм
  const moved = [first.left - initial.left, first.right - initial.right, first.top - initial.top, first.bottom - initial.bottom];
  ok(moved.every((d, i) => Math.abs(d - MM * [1, 5, 1, 1][i]) < 0.5), `четыре поля: ${JSON.stringify(moved)}`);
  await left.focus(); await left.press('ArrowLeft');
  ok(Math.abs((await p.evaluate(() => window.ens.getMeta().page.left)) - initial.left) < 0.5, 'обратная стрелка');
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const meta = E.getMeta();
    E.loadDoc(s.nodes.doc.create(null, [P('Первый раздел'), s.nodes.section_break.create({ page: { ...meta.page } }), P('Второй раздел')]), meta, 'ruler-section');
    const doc = E.view.state.doc;
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(doc, doc.content.size - 2)));
  });
  await p.waitForTimeout(300);
  await left.focus(); await left.press('Shift+ArrowRight');
  const result = await p.evaluate(() => {
    const E = window.ens, doc = E.view.state.doc;
    const section = doc.child(1).attrs.page;
    const back = E.importDocx(E.exportDocx(doc, E.getMeta(), 'ruler-section'));
    return { first: E.getMeta().page.left, second: section.left, backFirst: back.meta.page.left, backSecond: back.doc.child(1).attrs.page.left };
  });
  ok(Math.abs(result.first - initial.left) < 0.5 && Math.abs(result.second - (initial.left + 5 * MM)) < 0.5, `независимые поля: ${JSON.stringify(result)}`);
  ok(Math.abs(result.backFirst - result.first) < 0.1 && Math.abs(result.backSecond - result.second) < 0.1, `поля после DOCX: ${JSON.stringify(result)}`);
  await p.context().close();
});

await test('ленточные палитры «Шрифта»: в узком окне палитра цветов целиком на экране', async () => {
  const p = await page();
  await p.setViewportSize({ width: 420, height: 380 });
  await p.waitForTimeout(200);
  for (const k of [0, 1]) {
    const ar = (await p.$$('.split:has(.color-main) .split-arrow'))[k];
    const bb = await ar.boundingBox();
    await p.mouse.move(bb.x + 3, bb.y + 3);
    await p.mouse.down(); await p.mouse.up();
    await p.waitForTimeout(200);
    const r = await p.$eval('.palette', (e) => { const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom, w: innerWidth, h: innerHeight, hidden: e.hidden }; });
    ok(!r.hidden && r.l >= 0 && r.t >= 0 && r.r <= r.w && r.b <= r.h, `палитра ${k} в окне: ${JSON.stringify(r)}`);
    await p.mouse.click(10, 370);
  }
});

await test('табуляция при показе скрытых символов: без прямоугольника вкладки ленты, стрелка тонкой линией', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('до\tпосле'))]), E.getMeta(), 'tabmark');
    E.view.dom.classList.add('show-marks');
  });
  await p.waitForSelector('.ProseMirror span.pm-tab');
  const st = await p.$eval('.ProseMirror span.pm-tab', (e) => { const c = getComputedStyle(e); const a = getComputedStyle(e, '::after'); return { pad: c.paddingLeft, bb: c.borderBottomWidth, bg: c.backgroundColor, line: a.borderTopWidth, content: a.content }; });
  ok(st.pad === '0px' && st.bb === '0px', `табуляция без отступов вкладки: ${JSON.stringify(st)}`);
  ok(st.line === '1px', `линия в 1 px: ${JSON.stringify(st)}`);
});

await test('линейка: в списке метки двигают отдельно номер и текст пункта, маркеры тоже', async () => {
  const p = await page();
  const setup = (kind) => p.evaluate((kind) => {
    const E = window.ens, s = E.schema;
    const li = (t) => s.nodes.list_item.create(null, s.nodes.paragraph.create(null, s.text(t)));
    const list = kind === 'ol' ? s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null }, [li('Первый пункт списка'), li('Второй пункт')])
      : s.nodes.bullet_list.create(null, [li('Первый маркер'), li('Второй маркер')]);
    E.loadDoc(s.nodes.doc.create(null, [list]), E.getMeta(), 'ruler-list');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 5)));
  }, kind);
  const drag = async (sel, dx) => {
    const b = await (await p.$(sel)).boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down();
    await p.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 6 });
    await p.mouse.up();
    await p.waitForTimeout(250);
  };
  const lattrs = () => p.evaluate(() => { const a = window.ens.view.state.doc.firstChild.attrs; return { n: a.numIndent, h: a.hang }; });
  const xs = () => p.evaluate(() => { const li = document.querySelector('.ProseMirror li'); const t = li.querySelector('p'); return { li: li.getBoundingClientRect().left, text: t.getBoundingClientRect().left }; });
  for (const kind of ['ol', 'ul']) {
    await setup(kind);
    await p.waitForTimeout(400);
    await p.waitForSelector('#hr-inner .ri-left:not([hidden])');
    const x0 = await xs();
    // номер (верхний треугольник) +1 см: текст на месте, расстояние сокращается
    const a0 = await lattrs();
    await drag('#hr-inner .ri-first', 15);
    let a = await lattrs();
    const x1 = await xs();
    ok(a.n != null && a.h != null && a.n - (a0.n ?? 0) > 8, `${kind}: номер сдвинут: ${JSON.stringify(a)}`);
    ok(Math.abs(x1.text - x0.text) < 1.5, `${kind}: текст не сдвинулся: ${x0.text} → ${x1.text}`);
    // текст (нижний треугольник) +1 см: номер на месте, расстояние растёт
    const n1 = a.n, h1 = a.h;
    await drag('#hr-inner .ri-hang', 38);
    a = await lattrs();
    const x2 = await xs();
    ok(a.n === n1 && a.h - h1 > 20, `${kind}: текст сдвинут, номер на месте: ${JSON.stringify(a)}`);
    ok(x2.text - x1.text > 25, `${kind}: текст в вёрстке сдвинулся: ${x1.text} → ${x2.text}`);
    // квадрат: оба вместе
    const h2 = a.h;
    await p.waitForTimeout(700); // история склеивает правки быстрее 500 мс
    await drag('#hr-inner .ri-left', 19);
    a = await lattrs();
    ok(a.h === h2 && a.n - n1 > 10, `${kind}: квадрат сдвигает оба: ${JSON.stringify(a)}`);
    // отмена одним шагом
    await p.evaluate(() => window.ens.run('edit.undo'));
    ok((await lattrs()).n === n1, `${kind}: отмена возвращает отступ`);
  }
});

await test('линейка: метка номера идёт за курсором, текст уступает дорогу; подсказка и линия на месте метки', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const li = (t) => s.nodes.list_item.create(null, s.nodes.paragraph.create(null, s.text(t)));
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null }, [li('Первый пункт списка'), li('Второй пункт')])]), E.getMeta(), 'ruler-follow');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 5)));
  });
  await p.waitForTimeout(400);
  await p.waitForSelector('#hr-inner .ri-first:not([hidden])');
  const c = async (sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const [x, y] = await c('#hr-inner .ri-first');
  await p.mouse.move(x, y); await p.mouse.down();
  for (const dx of [20, 60, 120]) {
    await p.mouse.move(x + dx, y, { steps: 4 });
    await p.waitForTimeout(60);
    const [mx] = await c('#hr-inner .ri-first');
    const gx = await p.$eval('.ruler-guide', (e) => e.getBoundingClientRect().left);
    const tip = await p.$eval('.ruler-tip, #ruler-tip, .rtip', (e) => e.textContent).catch(() => '');
    ok(Math.abs(mx - (x + dx)) < 4, `метка номера идёт за курсором: курсор ${x + dx}, метка ${Math.round(mx)}`);
    ok(Math.abs(gx - mx) < 4, `линия на месте метки: метка ${Math.round(mx)}, линия ${Math.round(gx)}`);
    ok(/Номер/.test(tip), `подсказка называет, что двигаем: «${tip}»`);
  }
  await p.mouse.up();
  await p.waitForTimeout(250);
  const a = await p.evaluate(() => { const l = window.ens.view.state.doc.firstChild.attrs; const li = document.querySelector('.ProseMirror li'); const t = li.querySelector('p'); return { n: l.numIndent, h: l.hang, gap: t.getBoundingClientRect().left - li.getBoundingClientRect().left }; });
  ok(a.n > 80 && a.gap > 8, `номер ушёл правее, текст следом: ${JSON.stringify(a)}`);
});

await test('списки: отступ номера и расстояние до текста сохраняются в docx (w:lvl/w:ind), умолчания остаются умолчаниями', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const li = (t, ...more) => s.nodes.list_item.create(null, [s.nodes.paragraph.create(null, s.text(t)), ...more]);
    const inner = s.nodes.ordered_list.create({ order: 1, fmt: 'lowerLetter', scheme: null, numIndent: 10, hang: 24 }, [li('вложенный')]);
    const doc = s.nodes.doc.create(null, [
      s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null, numIndent: 28, hang: 20 }, [li('первый', inner), li('второй')]),
      s.nodes.paragraph.create(null, s.text('между')),
      s.nodes.bullet_list.create({ numIndent: 30, hang: 12 }, [li('маркер')]),
      s.nodes.paragraph.create(null, s.text('между')),
      s.nodes.ordered_list.create({ order: 1, fmt: 'decimal', scheme: null }, [li('обычный')]),
      s.nodes.bullet_list.create(null, [li('обычный маркер')]),
    ]);
    const b = E.importDocx(E.exportDocx(doc, E.getMeta(), 'li'));
    const a = (n) => ({ n: n.attrs.numIndent, h: n.attrs.hang });
    const top = b.doc.child(0), nested = top.firstChild.child(1);
    return { top: a(top), nested: a(nested), bullet: a(b.doc.child(2)), plain: a(b.doc.child(4)), plainBullet: a(b.doc.child(5)) };
  });
  eq(r.top, { n: 28, h: 20 }, 'номер и текст верхнего списка');
  eq(r.nested, { n: 10, h: 24 }, 'вложенный уровень');
  eq(r.bullet, { n: 30, h: 12 }, 'маркер');
  eq(r.plain, { n: null, h: null }, 'обычный нумерованный остаётся без своих отступов');
  eq(r.plainBullet, { n: null, h: null }, 'обычный маркированный остаётся без своих отступов');
});

await test('демо-документ Word: нумерация «с продолжением с 5» (w:startOverride) читается и сохраняется', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'demo'));
    const find = (doc) => { let sch = null; doc.descendants((n) => { if (n.type.name === 'ordered_list' && n.attrs.scheme && n.attrs.scheme[0].start === 5) sch = n.attrs.scheme[0].start; }); return sch; };
    return { a: find(a.doc), b: find(b.doc) };
  }, arr);
  eq(r, { a: 5, b: 5 }, 'список с пятого пункта: после чтения и после круга docx');
});

await test('демо-документ Word: рамка и заливка абзаца (w:pBdr, w:shd) читаются, видны и сохраняются в docx', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const list = (doc) => { const out = []; doc.descendants((n) => { if (n.type.name === 'paragraph' && n.attrs.borders) out.push({ t: n.textContent.slice(0, 12), b: n.attrs.borders, shade: n.attrs.shade }); }); return out; };
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'demo'));
    E.loadDoc(a.doc, a.meta, 'demo');
    const framed = list(a.doc).find((x) => x.t.startsWith('Рамка вокруг'));
    return { first: list(a.doc), again: list(b.doc), framed };
  }, arr);
  ok(r.first.length >= 2, `абзацев с рамкой: ${r.first.length}`);
  const f = r.framed;
  ok(f && f.b.t && f.b.l && f.b.r && f.b.b && f.b.b.s === 'double' && f.b.t.c === '#C00000' && !!f.shade, `рамка красная, внизу двойная, есть заливка: ${JSON.stringify(f)}`);
  eq(r.again.map((x) => [x.t, x.b, x.shade]), r.first.map((x) => [x.t, x.b, x.shade]), 'после круга docx рамки и заливки те же');
  await p.waitForTimeout(500);
  const css = await p.evaluate(() => { const e = [...document.querySelectorAll('.ProseMirror p')].find((q) => q.textContent.startsWith('Рамка вокруг')); if (!e) return null; const c = getComputedStyle(e); return { top: c.borderTopWidth, bottom: c.borderBottomStyle, bg: c.backgroundColor }; });
  ok(css && css.top !== '0px' && css.bottom === 'double' && css.bg !== 'rgba(0, 0, 0, 0)', `в вёрстке рамка и заливка: ${JSON.stringify(css)}`);
});

await test('линейки: поля и отступы абзаца тянутся мышью, видны метки столбцов и строк таблицы', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    E.loadDoc(s.nodes.doc.create(null, [P('Первый абзац для проверки отступов на линейке. '.repeat(4)), P('Второй абзац')]), E.getMeta(), 'ruler');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 5)));
  });
  await p.waitForTimeout(400);
  await p.waitForSelector('#hr-inner svg line', { state: 'attached' });
  await p.waitForSelector('#vr-inner svg line', { state: 'attached' });
  const drag = async (sel, dx, dy) => {
    const b = await (await p.$(sel)).boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down();
    await p.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 6 });
    await p.mouse.up();
    await p.waitForTimeout(250);
  };
  // левое поле: +1 см (≈38 px) → +28 pt
  const left0 = await p.evaluate(() => window.ens.getMeta().page.left);
  await drag('#hr-inner .rm >> nth=0', 38, 0);
  const left1 = await p.evaluate(() => window.ens.getMeta().page.left);
  ok(left1 - left0 > 25 && left1 - left0 < 32, `левое поле ${left0} → ${left1} pt`);
  // верхнее поле: −0,5 см
  const top0 = await p.evaluate(() => window.ens.getMeta().page.top);
  await drag('#vr-inner .rm >> nth=0', 0, -19);
  const top1 = await p.evaluate(() => window.ens.getMeta().page.top);
  ok(top0 - top1 > 10 && top0 - top1 < 18, `верхнее поле ${top0} → ${top1} pt`);
  // красная строка (первая строка) +1 см
  const attrs = () => p.evaluate(() => { const n = window.ens.view.state.doc.child(0); return { indent: n.attrs.indent, first: n.attrs.first, rindent: n.attrs.rindent }; });
  await drag('.ri-first', 38, 0);
  let a = await attrs();
  ok(a.first > 25 && a.first < 32 && !a.indent, `красная строка: ${JSON.stringify(a)}`);
  // отступ слева (квадрат): абзац целиком +1 см, красная строка сохраняется
  await drag('.ri-left', 38, 0);
  a = await attrs();
  ok(a.indent > 25 && a.indent < 32 && a.first > 25, `отступ слева: ${JSON.stringify(a)}`);
  // выступ (нижний треугольник): первая строка остаётся на месте, остальные сдвигаются
  const firstPos = a.indent + a.first;
  await drag('.ri-hang', 19, 0);
  a = await attrs();
  ok(Math.abs(a.indent + a.first - firstPos) < 1.5 && a.indent > 38, `выступ: ${JSON.stringify(a)}`);
  // отступ справа
  await drag('.ri-right', -38, 0);
  a = await attrs();
  ok(a.rindent > 25, `отступ справа: ${JSON.stringify(a)}`);
  const docx = await p.evaluate(() => { const E = window.ens; const b = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'r')); const n = b.doc.child(0); return { i: n.attrs.indent, f: n.attrs.first, r: n.attrs.rindent }; });
  ok(docx.r > 25 && docx.i > 38, `отступы после docx: ${JSON.stringify(docx)}`);
  // таблица: метки столбцов и строк, перетаскивание
  await p.evaluate(() => window.ens.run('insert.table'));
  await p.waitForSelector('.modal input');
  await p.click('.modal button.primary');
  await p.waitForTimeout(400);
  await p.waitForSelector('.rc');
  eq(await p.$$eval('.rc', (e) => e.length), 4, 'границы 3 столбцов');
  ok((await p.$$eval('.rr', (e) => e.length)) >= 3, 'границы строк');
  const widths = () => p.evaluate(() => { let w = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_row' && !w) w = n.content.content.map((c) => (c.attrs.colwidth ?? [null])[0]); }); return w; });
  await drag('.rc >> nth=1', 40, 0);
  const w1 = await widths();
  ok(w1[0] > 0 && w1[1] > 0, `ширины после перетаскивания: ${JSON.stringify(w1)}`);
  await drag('.rr >> nth=1', 0, 25);
  const rh = await p.evaluate(() => { let h = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_row' && h == null) h = n.attrs.height; }); return h; });
  ok(rh > 15, `высота первой строки: ${rh} pt`);
});

await test('таблица: границы и заливка, выравнивание, свойства; всё доживает до docx', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const cell = (t) => s.nodes.table_cell.create({ colwidth: [150] }, s.nodes.paragraph.create(null, s.text(t)));
    const row = (a, b) => s.nodes.table_row.create(null, [cell(a), cell(b)]);
    const table = s.nodes.table.create({ borders: true }, [row('А1', 'Б1'), row('А2', 'Б2')]);
    E.loadDoc(s.nodes.doc.create(null, [table, s.nodes.paragraph.create()]), E.getMeta(), 'tbl');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 4)));
  });
  await p.waitForTimeout(300);
  await p.evaluate(() => window.ens.run('table.borderDialog'));
  await p.waitForSelector('.modal');
  await p.selectOption('.modal select >> nth=0', 'table');
  // только внешние границы, пунктир 1 пт, красный; заливка
  await p.click('.modal button:has-text("Внешние")');
  await p.selectOption('.modal select >> nth=1', 'dashed');
  await p.click('.modal button.primary');
  await p.waitForTimeout(250);
  const cells = () => p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') out.push(n.attrs); }); return out; });
  let c = await cells();
  ok(c[0].borders && c[0].borders.t.s === 'dashed' && c[0].borders.l.s === 'dashed', `внешние границы A1: ${JSON.stringify(c[0].borders)}`);
  ok(c[0].borders.r.s === 'solid' && c[0].borders.b.s === 'solid', 'внутренние границы остались прежними');
  // заливка и выравнивание по вертикали
  await p.evaluate(() => window.ens.run('table.borderDialog'));
  await p.waitForSelector('.modal');
  await p.selectOption('.modal select >> nth=0', 'table');
  await p.click('.modal button:has-text("Внутренние")');
  await p.check('.modal label:has-text("залить") input');
  await p.click('.modal button:has-text("Убрать границы")');
  await p.waitForTimeout(250);
  c = await cells();
  ok(c[0].background && c[0].borders.r.s === 'none' && c[0].borders.t.s === 'dashed', `внутренние убраны, заливка есть: ${JSON.stringify(c[0])}`);
  await p.evaluate(() => window.ens.run('table.valign'));
  // свойства таблицы: по центру страницы, высота строки
  await p.evaluate(() => window.ens.run('table.props'));
  await p.waitForSelector('.modal');
  await p.selectOption('.modal select', 'center');
  await p.fill('.modal input[placeholder="авто"]', '1');
  await p.click('.modal button.primary');
  await p.waitForTimeout(250);
  const t = await p.evaluate(() => { let a = null, h = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table') a = n.attrs.align; if (n.type.name === 'table_row' && h == null) h = n.attrs.height; }); return { a, h }; });
  ok(t.a === 'center' && Math.abs(t.h - 28.3) < 1, `свойства: ${JSON.stringify(t)}`);
  // docx туда и обратно
  const back = await p.evaluate(() => {
    const E = window.ens;
    const d = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 't'));
    const out = { cells: [], align: null, h: null };
    d.doc.descendants((n) => { if (n.type.name === 'table_cell') out.cells.push(n.attrs); if (n.type.name === 'table') out.align = n.attrs.align; if (n.type.name === 'table_row' && out.h == null) out.h = n.attrs.height; });
    return out;
  });
  ok(back.align === 'center' && Math.abs(back.h - 28.3) < 1, `положение и высота после docx: ${back.align}, ${back.h}`);
  ok(back.cells[0].background && back.cells[0].borders && back.cells[0].borders.t.s === 'dashed' && back.cells[0].borders.r.s === 'none', `границы и заливка после docx: ${JSON.stringify(back.cells[0])}`);
});

await test('надписи, рамки абзацев и плавающие таблицы: чтение, положение на листе, запись обратно (и LibreOffice)', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', join(here, 'fixtures', 'frames.docx'));
  await p.waitForSelector('.ProseMirror .frame-box', { timeout: 5000 });
  await p.waitForTimeout(500);
  const info = await p.evaluate(() => {
    const E = window.ens;
    const frames = [];
    E.view.state.doc.descendants((n) => { if (n.type.name === 'frame') frames.push({ kind: n.attrs.kind, mode: n.attrs.float?.mode, hRel: n.attrs.float?.hRel, hOff: Math.round(n.attrs.float?.hOff ?? -1), vRel: n.attrs.float?.vRel, w: n.attrs.width, fill: n.attrs.fill, border: n.attrs.border?.c, text: n.textContent.slice(0, 40) }); return false; });
    const paper = document.querySelector('.paper').getBoundingClientRect();
    const rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left - paper.left), y: Math.round(r.top - paper.top), w: Math.round(r.width), h: Math.round(r.height) }; };
    return {
      frames, lossy: E.getMeta().lossy, header: JSON.stringify(E.getMeta().hf.header).includes('"frame"'),
      box: rect('.ProseMirror .frame-box.fr-front'), wrap: [...document.querySelectorAll('.ProseMirror .frame-box.fr-wrap')].map((e) => ({ float: getComputedStyle(e).float, table: e.classList.contains('fr-table') })),
      hf: rect('.paper .hf .frame-box'),
    };
  });
  const tb = info.frames.find((f) => f.fill === '#FFF2CC');
  ok(tb && tb.mode === 'front' && tb.hRel === 'page' && Math.abs(tb.hOff - 315) <= 2 && tb.border === '#FF0000' && tb.text.includes('Надпись'), `надпись: ${JSON.stringify(info.frames)}`);
  ok(info.frames.some((f) => f.kind === 'table') && info.frames.some((f) => f.text.includes('Рамка абзацев')), 'плавающая таблица и рамка абзацев прочитаны');
  ok(info.header, 'надпись в колонтитуле прочитана');
  ok(info.box && Math.abs(info.box.x - 315) <= 3 && Math.abs(info.box.y - 189) <= 3 && info.box.w > 270, `надпись на листе: ${JSON.stringify(info.box)}`);
  ok(info.hf && Math.abs(info.hf.x - 76) <= 3 && Math.abs(info.hf.y - 38) <= 3, `надпись в колонтитуле: ${JSON.stringify(info.hf)}`);
  ok(info.wrap.length >= 2 && info.wrap.every((w) => w.float === 'left' || w.float === 'right'), `обтекание: ${JSON.stringify(info.wrap)}`);
  eq(info.lossy.filter((x) => /надпис|фигур/.test(x)), [], 'о надписях не предупреждает');
  // запись обратно: положение, заливка, текст, плавающая таблица
  const back = await p.evaluate(() => {
    const E = window.ens;
    const d = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'f'));
    const frames = [];
    d.doc.descendants((n) => { if (n.type.name === 'frame') frames.push({ kind: n.attrs.kind, mode: n.attrs.float?.mode, hOff: Math.round(n.attrs.float?.hOff ?? -1), fill: n.attrs.fill, text: n.textContent.slice(0, 20) }); return false; });
    return { frames, hdr: JSON.stringify(d.meta.hf.header).includes('"frame"') };
  });
  const tb2 = back.frames.find((f) => f.fill === '#FFF2CC');
  ok(tb2 && tb2.mode === 'front' && Math.abs(tb2.hOff - 315) <= 2 && tb2.text.includes('Надпись'), `после docx: ${JSON.stringify(back.frames)}`);
  ok(back.frames.some((f) => f.kind === 'table') && back.hdr, 'таблица и надпись колонтитула после docx');
  // LibreOffice открывает записанный файл и видит текст надписи
  const bytes = await p.evaluate(() => [...window.ens.exportDocx(window.ens.view.state.doc, window.ens.getMeta(), 'f')]);
  const tmp = mkdtempSync(join(tmpdir(), 'ens-frames-'));
  writeFileSync(join(tmp, 'f.docx'), Buffer.from(bytes));
  execSync(`soffice --headless --convert-to pdf --outdir "${tmp}" "${tmp}/f.docx"`, { stdio: 'pipe', timeout: 90000 });
  const txt = execSync(`pdftotext "${tmp}/f.pdf" -`).toString().replace(/\s+/g, ' ');
  ok(/Надпись\s*:\s*реквизиты/.test(txt) && txt.includes('Шапка организации') && txt.includes('Директору') && txt.includes('Рамка абзацев'), `LibreOffice увидел надписи: ${txt.slice(0, 120).replace(/\n/g, ' | ')}`);
});

await test('надпись: вставка, выделение, ручки размера, перетаскивание, окно «Формат надписи»', async () => {
  const p = await page();
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('Абзац под надписью.')), s.nodes.paragraph.create(null, s.text('Второй абзац.'))]), E.getMeta(), 'tb'); });
  await p.waitForTimeout(300);
  await p.evaluate(() => window.ens.run('insert.textbox'));
  await p.waitForSelector('.ProseMirror .frame-box');
  await p.waitForTimeout(300);
  await p.keyboard.type('Реквизиты');
  eq(await p.evaluate(() => { let t = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'frame') t = n.textContent; }); return t; }), 'Реквизиты', 'в надписи можно печатать');
  await p.evaluate(() => window.ens.run('frame.select'));
  await p.waitForSelector('.img-ov:not([hidden]) .img-h-se');
  const attrs = () => p.evaluate(() => { let a = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'frame') a = n.attrs; }); return a; });
  const w0 = (await attrs()).width;
  const se = await (await p.$('.img-h-se')).boundingBox();
  await p.mouse.move(se.x + 4, se.y + 4);
  await p.mouse.down();
  await p.mouse.move(se.x + 64, se.y + 44, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(250);
  let a = await attrs();
  ok(a.width > w0 + 50 && a.height > 100, `размер надписи ${w0} → ${a.width}×${a.height}`);
  // перетаскивание
  const body = await (await p.$('.img-ov-body')).boundingBox();
  const h0 = a.float.hOff;
  await p.mouse.move(body.x + 30, body.y + 30);
  await p.mouse.down();
  await p.mouse.move(body.x + 90, body.y + 50, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  a = await attrs();
  ok(a.float.hRel === 'page' && a.float.hOff > h0 + 40, `надпись перетащена: ${JSON.stringify(a.float)}`);
  // окно: рамка, заливка, обтекание
  await p.evaluate(() => window.ens.run('image.format'));
  await p.waitForSelector('.modal');
  await p.fill('.modal .dlg-row:has-text("Ширина") input', '8');
  await p.selectOption('.modal .dlg-row:has-text("Рамка") select >> nth=0', 'dashed');
  await p.check('.modal label:has-text("залить") input');
  await p.selectOption('.modal .dlg-row:has-text("Обтекание") select', 'right');
  await p.click('.modal button.primary');
  await p.waitForTimeout(300);
  a = await attrs();
  ok(Math.abs(a.width - 302) <= 2 && a.border.s === 'dashed' && a.fill && a.float.mode === 'wrap' && a.float.side === 'right', `формат: ${JSON.stringify({ w: a.width, b: a.border, f: a.fill, fl: a.float.mode })}`);
  eq(await p.$eval('.ProseMirror .frame-box', (e) => getComputedStyle(e).float), 'right', 'обтекание справа');
  // в docx и обратно
  const back = await p.evaluate(() => { const E = window.ens; const d = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 't')); let f = null; d.doc.descendants((n) => { if (n.type.name === 'frame') f = { mode: n.attrs.float?.mode, side: n.attrs.float?.side, fill: n.attrs.fill, text: n.textContent, dash: n.attrs.border?.s }; }); return f; });
  ok(back && back.mode === 'wrap' && back.text === 'Реквизиты' && back.fill && back.dash === 'dashed', `после docx: ${JSON.stringify(back)}`);
  // удаление
  await p.evaluate(() => window.ens.run('image.delete'));
  eq(await p.$$eval('.ProseMirror .frame-box', (e) => e.length), 0, 'надпись удалена');
});

await test('таблица: сделать плавающей справа и вернуть в текст', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const cell = (t) => s.nodes.table_cell.create({ colwidth: [120] }, s.nodes.paragraph.create(null, s.text(t)));
    const table = s.nodes.table.create({ borders: true }, [s.nodes.table_row.create(null, [cell('Кому'), cell('Иванову')])]);
    E.loadDoc(s.nodes.doc.create(null, [table, s.nodes.paragraph.create(null, s.text('Обычный абзац, который обтекает таблицу справа налево. '.repeat(5)))]), E.getMeta(), 'fl');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 4)));
  });
  await p.waitForTimeout(300);
  await p.click('#tabs .tab:has-text("Таблица")');
  await p.selectOption('select[data-command="table.wrap"]', 'right');
  await p.waitForTimeout(400);
  eq(await p.$eval('.ProseMirror .frame-box.fr-table', (e) => getComputedStyle(e).float), 'right', 'таблица справа');
  const cols = await p.$$eval('.rc', (e) => e.length);
  ok(cols >= 2, `линейка видит столбцы плавающей таблицы: ${cols}`);
  await p.selectOption('select[data-command="table.wrap"]', 'inline');
  await p.waitForTimeout(300);
  eq(await p.$$eval('.ProseMirror .frame-box', (e) => e.length), 0, 'рамка-обёртка снята');
  eq(await p.evaluate(() => window.ens.view.state.doc.firstChild.type.name), 'table', 'таблица снова в потоке');
});

// ---- Проверка оформления и «рентген» ----
await test('проверка по ГОСТ: находит нарушения, «Исправить всё» приводит документ к профилю', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, m = E.getMeta();
    m.page = { ...m.page, left: 28, right: 14, top: 28, bottom: 28 }; // поля по 10 мм и меньше
    m.defaults = { font: 'Arial', size: 11, line: 1.15, before: 0, after: 0 };
    const long = 'Это длинный абзац основного текста, который должен соответствовать оформлению: отступ, выравнивание, шрифт и интервал по профилю. ';
    const P = (t, a) => s.nodes.paragraph.create(a || null, t ? s.text(t) : undefined);
    E.loadDoc(s.nodes.doc.create(null, [P('    ' + long + 'Он сказал "привет".'), P(long), P(''), P(''), P(''), P(long)]), m, 'gost');
  });
  await p.evaluate(() => window.ens.run('review.check'));
  await p.waitForSelector('.check-row');
  await p.selectOption('.check-modal select', 'gost7097');
  const bad = await p.$$eval('.check-row.bad .check-text > div:first-child', (e) => e.map((x) => x.textContent));
  for (const need of ['Поля, мм', 'Шрифт или размер вне профиля', 'Межстрочный интервал вне профиля', 'Абзацный отступ', 'не выровнен по ширине', 'Номера страниц', 'Отступ абзаца набран пробелами', 'Лишние пустые абзацы', 'Типографика']) ok(bad.some((x) => x.includes(need)), `не найдено замечание «${need}»: ${bad.join(' | ')}`);
  await p.click('.check-modal button:has-text("Исправить всё")');
  await p.waitForTimeout(300);
  const left = await p.$$eval('.check-row.bad .check-text > div:first-child', (e) => e.map((x) => x.textContent));
  eq(left, [], 'после «Исправить всё» замечаний не осталось');
  const r = await p.evaluate(() => { const E = window.ens, m = E.getMeta(); const d = E.view.state.doc; return { left: m.page.left, font: m.defaults.font, size: m.defaults.size, line: m.defaults.line, first: d.child(0).attrs.first, align: d.child(0).attrs.align, empties: [...Array(d.childCount).keys()].filter((i) => d.child(i).content.size === 0).length, hdr: JSON.stringify(m.hf.header).includes('"field"'), diff: m.hf.differentFirst, text: d.child(0).textContent, versions: E.hist().versions.map((v) => v.kind) }; });
  ok(r.left >= 56.6, `левое поле ${r.left}`);
  eq([r.font, r.size, r.line], ['Times New Roman', 14, 1], 'шрифт и интервал по профилю');
  ok(Math.abs(r.first - 35.4) < 1 && r.align === 'justify', 'отступ и выравнивание');
  ok(r.empties <= 1, `пустых абзацев осталось ${r.empties}`);
  ok(r.hdr && r.diff, 'номер страницы вверху, на первой странице нет');
  ok(r.text.includes('«привет»') && !r.text.startsWith(' '), `типографика и пробелы: ${r.text.slice(0, 40)}`);
  ok(r.versions.includes('before'), 'страховочная версия перед исправлением');
  await p.context().close();
});

await test('«рентген» форматирования: что задано вручную, сброс формата', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Текст');
  await p.keyboard.press('Control+KeyA');
  await p.keyboard.press('Control+KeyB');
  await p.selectOption('select[data-command="format.fontName"]', 'Arial');
  await p.keyboard.press('Control+KeyE');
  await p.keyboard.press('Control+Alt+KeyI');
  await p.waitForSelector('.inspector .insp-row');
  const man = await p.$$eval('.inspector .insp-row .man', (e) => e.map((x) => x.textContent));
  ok(man.includes('по центру') && man.includes('Arial') && man.includes('жирный'), `вручную: ${man}`);
  await p.click('.inspector button:has-text("Сбросить формат абзаца")');
  await p.click('.inspector button:has-text("Сбросить формат текста")');
  const after = await p.evaluate(() => { const n = window.ens.view.state.doc.firstChild; return [n.attrs.align, n.child(0).marks.length]; });
  eq(after, [null, 0], 'формат сброшен');
  await p.keyboard.press('Control+Alt+KeyI');
  await p.context().close();
});

await test('меню «Файл»: кнопка «Назад» видна, Esc и кнопка закрывают меню', async () => {
  const p = await page();
  await p.click('.tab.file');
  await p.waitForSelector('.text-backstage:not([hidden]) .bs-back', { timeout: 3000 });
  const st = await p.evaluate(() => {
    const b = document.querySelector('.text-backstage .bs-back');
    const r = b.getBoundingClientRect();
    return { icon: !!b.querySelector('svg'), w: Math.round(r.width), h: Math.round(r.height), title: b.getAttribute('title') };
  });
  ok(st.icon, 'значок как в ENS-Table');
  ok(st.w > 20 && st.h > 16, `кнопка не нулевая: ${JSON.stringify(st)}`);
  ok(/Esc/.test(st.title || ''), 'подсказка про Esc');
  await p.click('.text-backstage .bs-back');
  await p.waitForSelector('.text-backstage', { state: 'hidden', timeout: 3000 });
  await p.click('.tab.file');
  await p.waitForSelector('.text-backstage:not([hidden])');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.text-backstage', { state: 'hidden', timeout: 3000 });
  await p.context().close();
});

await test('меню открыто: правая кнопка и Ctrl+R/F5 не проходят; в полях ввода своё меню', async () => {
  const p = await page();
  const outcome = () => p.evaluate(() => {
    const fire = (el, init) => { const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); el.dispatchEvent(e); return e.defaultPrevented; };
    const ctx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.querySelector('.ProseMirror').dispatchEvent(ctx);
    // Своё меню, открытое этим событием, закрываем щелчком мимо — как пользователь.
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    return {
      ctx: ctx.defaultPrevented,
      ctrlR: fire(document.body, { key: 'r', ctrlKey: true }),
      f5: fire(document.body, { key: 'F5' }),
    };
  });
  // Меню WebView в документе подавлено всегда: вместо него своё контекстное меню (contextmenu.ts).
  eq(await outcome(), { ctx: true, ctrlR: false, f5: false }, 'без окна: меню WebView заменено своим, клавиши не трогаем');

  await p.click('.tab.file');
  await p.waitForSelector('.text-backstage:not([hidden])', { timeout: 3000 });
  eq(await outcome(), { ctx: true, ctrlR: true, f5: true }, 'при открытом меню перезапуск заблокирован');

  await p.keyboard.press('Escape');
  await p.waitForSelector('.text-backstage', { state: 'hidden', timeout: 3000 });

  // В окне с полем ввода вместо меню браузера своё (shared/input-menu.ts), иначе пропадёт «Вставить».
  await p.evaluate(() => window.ens.run('file.saveAs'));
  await p.waitForSelector('#dialog:not([hidden]) input[type=text]', { timeout: 3000 });
  const inField = await p.evaluate(() => {
    const input = document.querySelector('#dialog input[type=text]');
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    input.dispatchEvent(e);
    const r = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.querySelector('#dialog h2').dispatchEvent(r);
    const own = document.querySelector('.ctx-input');
    return { input: e.defaultPrevented, ownMenu: !!own && !own.hidden, heading: r.defaultPrevented };
  });
  eq(inField, { input: true, ownMenu: true, heading: true }, 'поле ввода: меню браузера подавлено, показано своё (вырезать, копировать, вставить); остальное окно без меню');
  await p.keyboard.press('Escape');

  eq(await outcome(), { ctx: true, ctrlR: false, f5: false }, 'после закрытия снова как обычно');
  await p.context().close();
});

await test('поиск формата в строку: условия, стили, вложенные абзацы и переходы', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const fmt = (font, size) => s.marks.textStyle.create({ font, size });
    const em = s.marks.em.create(), strong = s.marks.strong.create();
    const P = (text, marks = []) => s.nodes.paragraph.create(null, s.text(text, marks));
    const body = [
      P('Совпадает', [fmt('Arial', 14), strong, em]), P('По умолчанию'),
      s.nodes.paragraph.create(null, [s.text('Шрифт', [fmt('Arial', 12)]), s.text('Размер', [fmt('Tinos', 14), em])]),
      s.nodes.heading.create({ level: 1 }, s.text('Заголовок', [fmt('Arial', 14)])),
      s.nodes.bullet_list.create(null, s.nodes.list_item.create(null, P('В списке', [fmt('Arial', 14), em]))),
      s.nodes.table.create(null, s.nodes.table_row.create(null, s.nodes.table_cell.create(null, P('В таблице', [fmt('Arial', 14), em])))),
      P('С кавычками', [fmt('Times New Roman', 12.5)]), s.nodes.paragraph.create(),
    ];
    const meta = E.getMeta();
    meta.defaults = { ...meta.defaults, font: 'Arial', size: 14 };
    E.loadDoc(s.nodes.doc.create(null, body), meta, 'format-search');
    E.run('review.findFormat');
  });
  const input = p.locator('.format-search input');
  const hits = () => p.locator('.format-hit').allTextContents();
  eq(await hits(), [], 'пустой запрос');
  await input.fill('arial 14 курсив');
  const expected = ['1. Совпадает', '2. В списке', '3. В таблице'];
  eq(await hits(), expected, 'один фрагмент, без наследования настроек документа');
  await input.fill('Arial 14 жирный курсив');
  eq(await hits(), ['1. Совпадает'], 'сочетание жирного и курсива');
  await input.fill('Arial 14 без-жирного');
  eq(await hits(), ['1. Заголовок', '2. В списке', '3. В таблице'], 'без жирного');
  await input.fill('стиль:"Заголовок 1"');
  eq(await hits(), ['1. Заголовок'], 'стиль заголовка');
  await input.fill('стиль:Обычный Arial 14 курсив');
  eq(await hits(), expected, 'стиль и прямое форматирование');
  await input.fill('шрифт:"Times New Roman" размер:12,5');
  eq(await hits(), ['1. С кавычками'], 'пробелы в шрифте и дробный размер');
  await input.fill('стиль:Обычный');
  ok((await hits()).some((x) => x.includes('(пустой абзац)')), 'поиск пустого абзаца по стилю');
  for (const invalid of ['размер:abc', 'размер:0', 'размер:0x10', 'стиль:Нет', 'цвет:красный', 'шрифт:"Arial', 'жирный без-жирного', '14 12', 'шрифт:']) {
    await input.fill(invalid);
    eq(await hits(), [], 'ошибка очищает результаты');
    ok(!(await p.locator('.format-search [role=status]').textContent()).includes('Найдено'), 'ошибка запроса');
  }
  await input.fill('Несуществующий 99');
  eq(await p.locator('.format-search [role=status]').textContent(), 'Найдено абзацев: 0', 'нет совпадений');
  await input.fill('Arial 14 курсив');
  await p.locator('.format-hit').nth(2).click();
  ok(await p.locator('#dialog').isHidden(), 'диалог закрыт');
  eq(await p.evaluate(() => window.ens.view.state.selection.$from.parent.textContent), 'В таблице', 'переход в таблицу');
  await p.evaluate(() => window.ens.run('review.findFormat'));
  await input.fill('жирный'); await input.press('Enter');
  eq(await p.evaluate(() => window.ens.view.state.selection.$from.parent.textContent), 'Совпадает', 'Enter: первый результат');
  await p.evaluate(() => window.ens.run('review.findFormat'));
  await p.keyboard.press('Escape');
  ok(await p.locator('#dialog').isHidden(), 'Escape закрывает окно');
  await p.context().close();
});

await test('Alt+Q открывает однострочный поиск форматирования', async () => {
  const p = await page();
  await p.click('.ProseMirror'); await p.keyboard.press('Alt+KeyQ');
  ok(await p.locator('#search').evaluate((e) => e === document.activeElement), 'Alt+Q: фокус поиска команд');
  await p.locator('#search').fill('Поиск по форматированию'); await p.keyboard.press('Enter');
  await p.waitForSelector('.format-search input');
  ok(await p.locator('.format-search input').evaluate((e) => e === document.activeElement), 'фокус строки запроса');
  await p.keyboard.press('Escape'); await p.context().close();
});

await test('слияние: независимые правки, вставки, удаления, конфликты и вложенные абзацы', async () => {
  const p = await page();
  const failures = await p.evaluate(async () => {
    const { planMerge, resolveMerge } = await import('/src/merge.ts');
    const s = window.ens.schema;
    const P = (t, bold = false) => s.nodes.paragraph.create(null, t ? s.text(t, bold ? [s.marks.strong.create()] : []) : null);
    const D = (a) => s.nodes.doc.create(null, a.map((x) => typeof x === 'string' ? P(x) : x));
    const failures = [];
    const check = (b, m, t, expected, count = 0, choice = 'mine') => {
      const plan = planMerge(D(b), D(m), D(t));
      if (plan.conflicts !== count) failures.push('число конфликтов: ' + JSON.stringify([b, m, t, plan.conflicts]));
      const choices = new Map(Array.from({ length: count }, (_, i) => [i, choice]));
      const doc = resolveMerge(plan, choices);
      if (!doc.eq(D(expected.length ? expected : ['']))) failures.push('результат: ' + JSON.stringify(doc.toJSON()) + ' / ' + JSON.stringify(expected));
      if (count) {
        try { resolveMerge(plan, new Map()); failures.push('конфликт разрешён без выбора'); } catch { /* ожидаемая ошибка */ }
      }
    };
    check(['A', 'B', 'C'], ['X', 'B', 'C'], ['A', 'B', 'Y'], ['X', 'B', 'Y']);
    check(['A', 'B'], ['X', 'A', 'B'], ['A', 'B', 'Y'], ['X', 'A', 'B', 'Y']);
    check(['A', 'B', 'C'], ['A', 'C'], ['A', 'B', 'Y'], ['A', 'Y']);
    check(['A'], ['X'], ['Y'], ['Y'], 1, 'theirs');
    check(['A'], ['X'], ['Y'], ['A'], 1, 'base');
    check(['A'], [], ['Y'], [], 1);
    check(['A'], ['X', 'A'], ['Y', 'A'], ['X', 'A'], 1);
    check(['A'], ['X'], ['X'], ['X']);
    check(['A'], [P('A', true)], ['B'], [P('A', true)], 1);
    const list = (a) => s.nodes.bullet_list.create(null, a.map((t) => s.nodes.list_item.create(null, P(t))));
    check([list(['A', 'B', 'C'])], [list(['X', 'B', 'C'])], [list(['A', 'B', 'Y'])], [list(['X', 'B', 'Y'])]);
    const table = (a) => s.nodes.table.create(null, s.nodes.table_row.create(null, a.map((t) => s.nodes.table_cell.create(null, P(t)))));
    check([table(['A', 'B', 'C'])], [table(['X', 'B', 'C'])], [table(['A', 'B', 'Y'])], [table(['X', 'B', 'Y'])]);
    for (let i = 1; i < 20; i++) {
      const a = Array.from({ length: i }, (_, j) => 'абзац ' + j);
      check(a, [...a, 'новый'], a, [...a, 'новый']);
      check(a, a, a.slice(1), a.slice(1));
      check(a, a.slice(1), a.slice(1), a.slice(1));
    }
    return failures;
  });
  eq(failures, [], 'регрессии слияния');
  await p.context().close();
});

await test('слияние по фрагментам: разные слова одного абзаца объединяются, спорное слово — отдельный конфликт', async () => {
  const p = await page();
  const r = await p.evaluate(async () => {
    const { planMerge, resolveMerge } = await import('/src/merge.ts');
    const s = window.ens.schema;
    const P = (t, attrs) => s.nodes.paragraph.create(attrs, t ? s.text(t) : null);
    const D = (...a) => s.nodes.doc.create(null, a);
    const run = (b, m, t, choice = 'theirs') => {
      const plan = planMerge(D(b), D(m), D(t));
      const doc = resolveMerge(plan, new Map(Array.from({ length: plan.conflicts }, (_, i) => [i, choice])));
      return [plan.conflicts, doc.textContent, doc.firstChild.attrs.align];
    };
    const base = 'Мама мыла раму вечером.';
    const bold = s.nodes.paragraph.create(null, [s.text('Мама', [s.marks.strong.create()]), s.text(' мыла раму вечером.')]);
    const both = resolveMerge(planMerge(D(P(base)), D(bold), D(P('Мама мыла окно вечером.'))), new Map());
    return {
      apart: run(P(base), P('Папа мыла раму вечером.'), P('Мама мыла раму утром.')),
      attrs: run(P(base), P(base, { align: 'center' }), P('Мама мыла окно вечером.')),
      word: [run(P(base), P('Папа мыла окно вечером.'), P('Мама мыла дверь утром.'), 'mine'), run(P(base), P('Папа мыла окно вечером.'), P('Мама мыла дверь утром.'))],
      rewrite: run(P('Срок поставки десять дней.'), P('Оплата в течение пяти суток.'), P('Срок поставки двадцать дней.')),
      align: run(P(base, null), P('Папа мыла раму вечером.', { align: 'center' }), P('Мама мыла раму утром.', { align: 'right' })),
      format: [both.textContent, both.firstChild.firstChild.marks.map((m) => m.type.name)],
      two: run(P('Один два три.'), P('Ноль два три.'), P('Один два пять.')),
    };
  });
  eq(r.apart, [0, 'Папа мыла раму утром.', null], 'разные слова — без конфликтов');
  eq(r.attrs, [0, 'Мама мыла окно вечером.', 'center'], 'выравнивание одной копии и слово другой');
  eq(r.word, [[1, 'Папа мыла окно вечером.', null], [1, 'Папа мыла дверь утром.', null]], 'спорный фрагмент — только «раму вечером», «Папа» объединено');
  eq([r.rewrite[0] > 0, r.rewrite[1].startsWith('Срок поставки двадцать') || r.rewrite[1].includes('двадцать')], [true, true], `переписанная фраза против правки слова — конфликт: ${r.rewrite}`);
  eq(r.align[0], 1, 'разные выравнивания — конфликт на весь абзац');
  eq(r.format, ['Мама мыла окно вечером.', ['strong']], 'оформление и слово объединяются');
  eq(r.two, [0, 'Ноль два пять.', null], 'два слова по краям');
  await p.context().close();
});

await test('слияние: локальные DOCX, выбор конфликтов, отмена и сохранение результата', async () => {
  const p = await page();
  const files = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const make = (texts) => [...E.exportDocx(s.nodes.doc.create(null, texts.map((t) => s.nodes.paragraph.create(null, s.text(t)))), E.getMeta(), 'copy')];
    return [make(['Основа', 'Общий']), make(['Мой', 'Общий']), make(['Коллега', 'Общий'])];
  });
  await p.click('.ProseMirror'); await p.keyboard.type('Текущий документ');
  const before = await json(p);
  await p.evaluate(() => window.ens.run('review.mergeCopies'));
  await p.locator('.merge-dialog button', { hasText: 'Сравнить копии' }).click();
  ok((await p.locator('.merge-dialog [role=status]').textContent()).includes('все три'), 'нужны три файла');
  for (let i = 0; i < 3; i++) await p.locator(`[data-merge-file="${i}"]`).setInputFiles({ name: `copy-${i}.docx`, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(files[i]) });
  await p.locator('.merge-dialog button', { hasText: 'Сравнить копии' }).click();
  await p.waitForSelector('.merge-conflict select');
  ok(await p.locator('.merge-results > button.primary').isDisabled(), 'без выбора применять нельзя');
  eq(await json(p), before, 'сравнение не меняет текущий документ');
  await p.keyboard.press('Escape');
  eq(await json(p), before, 'отмена не меняет документ');
  await p.evaluate(() => window.ens.run('review.mergeCopies'));
  for (let i = 0; i < 3; i++) await p.locator(`[data-merge-file="${i}"]`).setInputFiles({ name: `copy-${i}.docx`, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(files[i]) });
  await p.locator('.merge-dialog button', { hasText: 'Сравнить копии' }).click();
  await p.waitForSelector('.merge-conflict select');
  eq(await p.locator('.merge-conflict select').inputValue(), '', 'до выбора показан пустой пункт, а не готовое решение');
  await p.locator('.merge-conflict select').selectOption('theirs');
  await p.locator('.merge-results > button.primary').click();
  await p.locator('.modal button', { hasText: 'Не сохранять' }).click();
  eq(await text(p), 'Коллега|Общий', 'выбран вариант коллеги');
  ok(await p.evaluate(() => window.ens.isDirty()), 'объединённый документ не сохранён');
  const back = await p.evaluate(() => { const E = window.ens; return E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'merged')).doc.toJSON(); });
  eq(back, await json(p), 'результат переживает DOCX');
  await p.context().close();
});

await test('слияние: ключи параметров, бинарные данные и подсказка о неверной основе', async () => {
  const p = await page();
  const failures = await p.evaluate(async () => {
    const { mergeKey, describeMeta, baseOverlap } = await import('/src/merge.ts');
    const failures = [];
    const t = (cond, msg) => { if (!cond) failures.push(msg); };
    t(mergeKey({ a: 1, b: [2, { c: 3, d: 4 }] }) === mergeKey({ b: [2, { d: 4, c: 3 }], a: 1 }), 'порядок ключей');
    t(mergeKey({ a: 1, b: undefined }) === mergeKey({ a: 1 }), 'undefined как отсутствие свойства');
    t(mergeKey({ a: 1 }) !== mergeKey({ a: 2 }), 'разные значения');
    t(mergeKey(new Uint8Array([1, 2, 3])) === mergeKey(new Uint8Array([1, 2, 3])), 'одинаковые байты');
    t(mergeKey(new Uint8Array([1, 2, 3])) !== mergeKey(new Uint8Array([1, 2, 4])), 'разные байты');
    t(mergeKey(new Map([['x', 1]])) !== mergeKey(new Map([['x', 2]])), 'Map сравнивается по содержимому');
    t(mergeKey(new Map([['x', 1], ['y', 2]])) === mergeKey(new Map([['y', 2], ['x', 1]])), 'порядок записей Map');
    t(describeMeta({ img: new Uint8Array(100000) }).length < 200, 'бинарные данные не раздувают просмотр');
    const s = window.ens.schema;
    const doc = (texts) => s.nodes.doc.create(null, texts.map((x) => s.nodes.paragraph.create(null, s.text(x))));
    t(baseOverlap(doc(['a', 'b', 'c', 'd']), doc(['a', 'b', 'c', 'd', 'e'])) === 1, 'основа целиком сохранена');
    t(baseOverlap(doc(['a', 'b', 'c', 'd']), doc(['x', 'y', 'z'])) === 0, 'общего нет');
    t(baseOverlap(doc(['a', 'b', 'c', 'd']), doc(['a', 'b', 'x'])) === 0.5, 'половина общего');
    return failures;
  });
  eq(failures, [], 'ключи и основа слияния');
  await p.context().close();
});
await test('вёрстка: строка с выступом и табуляциями не выходит левее листа (DOCX туда и обратно)', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const mk = (indent, first, t) => s.nodes.paragraph.create({ indent, first }, s.text(t));
    // Выступ больше отступа слева, первая строка шире выступа, табуляции — образец артефакта.
    const doc = s.nodes.doc.create(null, [
      mk(36, -36, 'а)\tКороткий выступ, всё по правилам'),
      mk(18, -54, 'Пункт1234567890\tтекст шире выступа\tи ещё табуляция'),
      mk(null, -200, 'Очень\tдлинный\tвыступ\tза поле и за край листа'),
      mk(-150, null, 'Отрицательный отступ слева больше поля'),
    ]);
    const back = E.importDocx(E.exportDocx(doc, E.getMeta(), 'x'));
    E.loadDoc(back.doc, back.meta, 'x');
    const paper = document.querySelector('.paper').getBoundingClientRect().left;
    const firsts = [...E.view.dom.querySelectorAll('p')].map((el) => {
      const rg = document.createRange();
      rg.selectNodeContents(el);
      return Math.min(...[...rg.getClientRects()].map((x) => x.left)) - paper;
    });
    return { firsts, attrs: back.doc.content.content.map((n) => [n.attrs.indent, n.attrs.first]) };
  });
  eq(r.attrs, [[36, -36], [18, -54], [null, -200], [-150, null]], 'отступы пережили DOCX без изменений');
  r.firsts.forEach((x, i) => ok(x >= -0.5, `абзац ${i + 1}: начало строки левее листа на ${(-x).toFixed(1)} px`));
  ok(r.firsts[0] > 100, 'обычный выступ внутри поля не тронут');
  await p.context().close();
});
await test('рисунок «за текстом»: обычный щелчок выделяет его там, где нет букв, буквы над ним остаются тексту', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    // Рисунок 300×200 px за первыми строками: над его верхом текст, ниже — пустые абзацы.
    const float = { mode: 'behind', hRel: 'page', hOff: 100, hAlign: null, vRel: 'page', vOff: 50, vAlign: null, dist: [0, 0, 8, 8] };
    const img = s.nodes.image.create({ src: png, width: 300, height: 200, float });
    const P = (c) => s.nodes.paragraph.create(null, c);
    E.loadDoc(s.nodes.doc.create(null, [P([s.text('Текст над рисунком '), img, s.text('продолжается')]), P(), P(), P(), P(), P(), P()]), E.getMeta(), 'behind');
  }, PNG);
  await p.waitForTimeout(400);
  const kind = () => p.evaluate(() => { const sel = window.ens.view.state.selection; return sel.node ? sel.node.type.name : 'text'; });
  const img = await (await p.$('.ProseMirror img.fl-behind')).boundingBox();
  // Нижняя часть рисунка: под ней пустые абзацы — щелчок выбирает рисунок, появляются ручки.
  await p.mouse.click(img.x + img.width / 2, img.y + img.height - 15);
  eq(await kind(), 'image', 'щелчок по пустому месту над рисунком');
  await p.waitForSelector('.img-ov.abs:not([hidden]) .img-h-se');
  // Ручкой можно менять размер: одна запись в истории.
  const se = await (await p.$('.img-h-se')).boundingBox();
  await p.mouse.move(se.x + 4, se.y + 4);
  await p.mouse.down();
  await p.mouse.move(se.x - 56, se.y - 36, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  const w = await p.evaluate(() => { let a = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') a = n.attrs; }); return a.width; });
  ok(w < 280, `ширина уменьшилась: ${w}`);
  // Щелчок по букве первой строки, которая лежит поверх рисунка, ставит курсор в текст.
  const letter = await p.evaluate(() => {
    const t = window.ens.view.dom.querySelector('p').firstChild;
    const r = document.createRange(); r.setStart(t, 2); r.setEnd(t, 3);
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  const im2 = await (await p.$('.ProseMirror img.fl-behind')).boundingBox();
  ok(letter.y > im2.y && letter.x > im2.x, `буква лежит над рисунком: ${JSON.stringify([letter, im2])}`);
  await p.mouse.click(letter.x, letter.y);
  eq(await kind(), 'text', 'щелчок по букве — курсор в тексте');
  await p.context().close();
});
await test('линейки «живые»: отступ, поле и столбец двигаются за мышью, в истории одна запись', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const long = 'Длинный абзац для проверки отступов, который переносится на несколько строк. '.repeat(4);
    const cell = (t) => s.nodes.table_cell.create(null, s.nodes.paragraph.create(null, s.text(t)));
    const row = () => s.nodes.table_row.create(null, [cell('а'), cell('б'), cell('в')]);
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text(long)), s.nodes.table.create({ borders: true }, [row(), row()])]), E.getMeta(), 'live');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 3)));
    E.view.focus();
  });
  await p.waitForSelector('#hr-inner .ri-left:not([hidden])');
  const paraLeft = () => p.evaluate(() => window.ens.view.dom.querySelector('p').getBoundingClientRect().left);
  const indent = () => p.evaluate(() => window.ens.view.state.doc.firstChild.attrs.indent);
  const x0 = await paraLeft();
  // Отступ слева: во время перетаскивания абзац уже сдвинут, документ ещё не изменён.
  const m = await (await p.$('#hr-inner .ri-left')).boundingBox();
  await p.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
  await p.mouse.down();
  await p.mouse.move(m.x + m.width / 2 + 30, m.y + m.height / 2, { steps: 3 });
  await p.mouse.move(m.x + m.width / 2 + 60, m.y + m.height / 2, { steps: 3 });
  const mid = await paraLeft();
  ok(mid - x0 > 50, `абзац двигается за мышью: ${x0} → ${mid}`);
  eq(await indent(), null, 'до отпускания документ не меняется');
  const m2 = await (await p.$('#hr-inner .ri-left')).boundingBox();
  ok(m2.x - m.x > 50, 'метка отступа едет за мышью');
  await p.mouse.up();
  const ind = await indent();
  ok(ind > 40, `после отпускания отступ записан: ${ind}`);
  // Одна запись в истории: одна отмена возвращает исходное, вторая ничего не меняет.
  await p.keyboard.press('Control+KeyZ');
  eq(await indent(), null, 'одна отмена — исходный отступ');
  const t = await text(p);
  await p.keyboard.press('Control+KeyZ');
  eq(await text(p), t, 'вторая отмена ничего не меняет');
  ok(Math.abs((await paraLeft()) - x0) < 1, 'предпросмотр снят');
  // Левое поле: текст перетекает до отпускания.
  const pageLeft = () => p.evaluate(() => window.ens.getMeta().page.left);
  const L0 = await pageLeft();
  const lm = await (await p.$('#hr-inner .rm[aria-label="Левое поле"]')).boundingBox();
  await p.mouse.move(lm.x + lm.width / 2, lm.y + lm.height / 2);
  await p.mouse.down();
  await p.mouse.move(lm.x + lm.width / 2 + 40, lm.y + lm.height / 2, { steps: 4 });
  ok((await paraLeft()) - x0 > 30, 'поле: текст сдвинулся до отпускания');
  eq(await pageLeft(), L0, 'поле: документ не изменён до отпускания');
  await p.mouse.up();
  ok((await pageLeft()) - L0 > 20, 'поле записано');
  // Столбец таблицы: ширина меняется за мышью, запись — одна.
  await p.evaluate(() => {
    const E = window.ens; let pos = 0;
    E.view.state.doc.descendants((n, q) => { if (!pos && n.type.name === 'table_cell') pos = q + 2; });
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, pos)));
  });
  await p.waitForSelector('#hr-inner .rc');
  const cellW = () => p.evaluate(() => window.ens.view.dom.querySelector('td').getBoundingClientRect().width);
  const colw = () => p.evaluate(() => { let c = null; window.ens.view.state.doc.descendants((n) => { if (!c && n.type.name === 'table_cell') c = n.attrs.colwidth; }); return c; });
  const w0 = await cellW();
  const c0 = await colw();
  const rc = (await p.$$('#hr-inner .rc'))[1];
  const b = await rc.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2, { steps: 4 });
  ok((await cellW()) - w0 > 30, `столбец шире до отпускания: ${w0} → ${await cellW()}`);
  eq(await colw(), c0, 'ширина в документе не изменена до отпускания');
  await p.mouse.up();
  ok((await colw())?.[0] > w0 + 20, `ширина записана: ${JSON.stringify(await colw())}`);
  await p.keyboard.press('Control+KeyZ');
  eq(await colw(), c0, 'одна отмена возвращает ширину');
  await p.context().close();
});

await test('обрезка рисунка: во время перетаскивания видна отрезаемая часть', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('А '), s.nodes.image.create({ src: png, width: 200, height: 100 })])]), E.getMeta(), 'crop');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, 3)));
    E.run('image.crop');
  }, PNG);
  await p.waitForSelector('.img-ov.crop:not([hidden]) .img-h-e');
  const e = await (await p.$('.img-h-e')).boundingBox();
  const img0 = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox();
  await p.mouse.move(e.x + 4, e.y + 4);
  await p.mouse.down();
  await p.mouse.move(e.x - 56, e.y + 4, { steps: 4 });
  const g = await p.$('.crop-ghost');
  ok(g, 'полупрозрачный полный рисунок показан');
  const gb = await g.boundingBox();
  ok(Math.abs(gb.x - img0.x) < 2 && Math.abs(gb.width - img0.width) < 2, `призрак на месте исходного рисунка: ${JSON.stringify([gb, img0])}`);
  await p.mouse.up();
  ok(!(await p.$('.crop-ghost')), 'после отпускания призрак убран');
  const crop = await p.evaluate(() => { let c = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') c = n.attrs.crop; }); return c; });
  ok(crop && crop[2] > 0.2, `обрезано справа: ${JSON.stringify(crop)}`);
  await p.context().close();
});
await test('таблица: перемещение за ручку в углу, линия места, одна запись в истории, Esc отменяет', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const cell = (t) => s.nodes.table_cell.create(null, P(t));
    const tbl = s.nodes.table.create({ borders: true }, [s.nodes.table_row.create(null, [cell('А1'), cell('Б1')]), s.nodes.table_row.create(null, [cell('А2'), cell('Б2')])]);
    E.loadDoc(s.nodes.doc.create(null, [P('Первый'), tbl, P('Второй'), P('Третий'), P('Четвёртый')]), E.getMeta(), 'move');
  });
  const order = () => p.evaluate(() => { const o = []; window.ens.view.state.doc.forEach((n) => o.push(n.type.name === 'table' ? 'T' : n.textContent)); return o.join(','); });
  eq(await order(), 'Первый,T,Второй,Третий,Четвёртый', 'исходный порядок');
  // Ручка появляется при наведении на таблицу.
  const cellBox = await (await p.$('.ProseMirror td')).boundingBox();
  await p.mouse.move(cellBox.x + 10, cellBox.y + 10);
  await p.waitForSelector('.tbl-move:not([hidden])');
  const h = await (await p.$('.tbl-move')).boundingBox();
  const tb = await (await p.$('.ProseMirror table')).boundingBox();
  ok(h.x < tb.x && h.y < tb.y && tb.x - h.x < 30, 'ручка у левого верхнего угла таблицы');
  // Путь от таблицы к ручке её не прячет.
  await p.mouse.move(h.x + h.width / 2, h.y + h.height / 2, { steps: 5 });
  ok(!(await p.$eval('.tbl-move', (e) => e.hidden)), 'ручка не исчезла по дороге');
  const target = await p.evaluate(() => { const ps = window.ens.view.dom.querySelectorAll(':scope > p'); const r = ps[ps.length - 1].getBoundingClientRect(); return { x: r.left + 20, y: r.bottom - 3 }; });
  // Esc отменяет перетаскивание.
  await p.mouse.down();
  await p.mouse.move(target.x, target.y, { steps: 6 });
  ok(await p.$eval('.tbl-drop', (e) => !e.hidden), 'линия места вставки видна');
  await p.keyboard.press('Escape');
  await p.mouse.up();
  eq(await order(), 'Первый,T,Второй,Третий,Четвёртый', 'Esc: таблица осталась на месте');
  // Перенос в конец документа.
  await p.mouse.move(cellBox.x + 10, cellBox.y + 10);
  await p.waitForSelector('.tbl-move:not([hidden])');
  const h2 = await (await p.$('.tbl-move')).boundingBox();
  await p.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2, { steps: 3 });
  await p.mouse.down();
  await p.mouse.move(target.x, target.y, { steps: 6 });
  await p.mouse.up();
  eq(await order(), 'Первый,Второй,Третий,Четвёртый,T', 'таблица перенесена в конец');
  ok(await p.evaluate(() => window.ens.view.state.selection.$from.node(1).type.name === 'table'), 'курсор в перенесённой таблице');
  ok((await p.evaluate(() => window.ens.view.state.doc.lastChild.textContent)) === 'А1Б1А2Б2', 'содержимое таблицы цело');
  // Одна отмена возвращает на место.
  await p.keyboard.press('Control+KeyZ');
  eq(await order(), 'Первый,T,Второй,Третий,Четвёртый', 'одна отмена возвращает таблицу');
  // Перенос в начало (до первого абзаца) и запись в DOCX.
  await p.mouse.move(cellBox.x + 10, cellBox.y + 10);
  await p.waitForSelector('.tbl-move:not([hidden])');
  const h3 = await (await p.$('.tbl-move')).boundingBox();
  const first = await p.evaluate(() => { const r = window.ens.view.dom.querySelector(':scope > p').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 2 }; });
  await p.mouse.move(h3.x + h3.width / 2, h3.y + h3.height / 2, { steps: 3 });
  await p.mouse.down();
  await p.mouse.move(first.x, first.y, { steps: 6 });
  await p.mouse.up();
  eq(await order(), 'T,Первый,Второй,Третий,Четвёртый', 'таблица перенесена в начало');
  const back = await p.evaluate(() => { const E = window.ens; const b = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'm')); const o = []; b.doc.forEach((n) => o.push(n.type.name === 'table' ? 'T' : n.textContent)); return o.join(','); });
  ok(back.startsWith('T,Первый,Второй,Третий,Четвёртый'), `DOCX: ${back}`);
  await p.context().close();
});
await test('демо-документ Word: плавающая картинка «от абзаца» стоит у верха своего абзаца, а не в конце текста', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    let total = 0, first = 0;
    a.doc.descendants((n) => {
      if (n.type.name !== 'paragraph' || n.childCount < 2) return;
      const fl = []; n.forEach((c, o, i) => { if (c.type.name === 'image' && c.attrs.float && c.attrs.float.vRel === 'paragraph') fl.push(i); });
      if (fl.length) { total++; if (fl[0] === 0) first++; }
    });
    E.loadDoc(a.doc, a.meta, 'demo');
    return { total, first };
  }, arr);
  ok(r.total >= 4, `абзацев с плавающими картинками: ${r.total}`);
  eq(r.first, r.total, 'во всех таких абзацах картинка первая');
  await p.waitForTimeout(1500);
  const g = await p.evaluate(() => {
    const h = [...document.querySelectorAll('.ProseMirror h2, .ProseMirror h3, .ProseMirror p')].find((q) => q.textContent.startsWith('6.1.'));
    const img = h && h.nextElementSibling && h.nextElementSibling.querySelector('img.fl');
    if (!img) return null;
    const a = img.getBoundingClientRect(), hb = h.getBoundingClientRect(), pm = document.querySelector('.ProseMirror').getBoundingClientRect();
    return { dy: a.top - hb.bottom, inRight: (a.left - pm.left) / pm.width };
  });
  ok(g && g.dy > -10 && g.dy < 30 && g.inRight > 0.6, `картинка 6.1 у верха абзаца справа: ${JSON.stringify(g)}`);
});

await test('таблица: высота строки — перетаскиванием нижней границы в таблице и меткой левой линейки', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const cell = (t) => s.nodes.table_cell.create(null, P(t));
    const tbl = s.nodes.table.create({ borders: true }, [0, 1, 2].map((i) => s.nodes.table_row.create(null, [cell('а' + i), cell('б' + i)])));
    E.loadDoc(s.nodes.doc.create(null, [P('х'), tbl, P('у')]), E.getMeta(), 'rows');
  });
  await p.waitForTimeout(400); // даём странице перестроиться, чтобы клик попал в ячейку
  const heights = () => p.evaluate(() => { const o = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_row') o.push(n.attrs.height); }); return o; });
  const tr0 = await p.evaluate(() => { const r = document.querySelector('.ProseMirror tr').getBoundingClientRect(); return { x: r.left, b: r.bottom }; });
  await p.mouse.move(tr0.x + 20, tr0.b - 1);
  ok(await p.$eval('.ProseMirror', (e) => e.classList.contains('row-edge')), 'у нижней границы строки курсор «изменить высоту»');
  await p.mouse.down();
  await p.mouse.move(tr0.x + 20, tr0.b + 20, { steps: 4 });
  await p.mouse.move(tr0.x + 20, tr0.b + 40, { steps: 4 });
  await p.mouse.up();
  const h = await heights();
  ok(h[0] > 40 && h[1] == null && h[2] == null, `высота только у первой строки: ${h}`);
  // метка левой линейки
  const cb = await (await p.$('.ProseMirror td')).boundingBox();
  await p.mouse.click(cb.x + 10, cb.y + 10);
  await p.waitForSelector('.rr');
  const rr = await p.$$eval('.rr', (e) => e.map((m) => { const r = m.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
  await p.mouse.move(rr[2][0], rr[2][1]);
  await p.mouse.down();
  await p.mouse.move(rr[2][0], rr[2][1] + 20, { steps: 4 });
  await p.mouse.move(rr[2][0], rr[2][1] + 40, { steps: 4 });
  await p.mouse.up();
  const h2 = await heights();
  ok(h2[1] > 40, `метка линейки меняет вторую строку: ${h2}`);
  await p.context().close();
});
await test('линейка: метки столбцов совпадают со столбцами, даже если первая строка объединена', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const cell = (t, a = {}) => s.nodes.table_cell.create({ colwidth: null, ...a }, P(t));
    const tbl = s.nodes.table.create({ borders: true }, [
      s.nodes.table_row.create(null, [cell('шапка', { colspan: 2 }), cell('в')]),
      s.nodes.table_row.create(null, [cell('а'), cell('б'), cell('в')]),
    ]);
    E.loadDoc(s.nodes.doc.create(null, [P('х'), tbl, P('у')]), E.getMeta(), 'cols');
  });
  await p.waitForTimeout(400); // даём странице перестроиться, чтобы клик попал в ячейку
  const cb = await (await p.$$('.ProseMirror tr:nth-child(2) td'))[0].boundingBox();
  await p.mouse.click(cb.x + 10, cb.y + 10);
  await p.waitForSelector('.rc');
  const rc = await p.$$eval('.rc', (e) => e.map((m) => { const r = m.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
  eq(rc.length, 4, 'меток на одну больше, чем столбцов');
  const before = await p.$$eval('.ProseMirror tr:nth-child(2) td', (e) => e.map((c) => Math.round(c.getBoundingClientRect().width)));
  await p.mouse.move(rc[1][0], rc[1][1]);
  await p.mouse.down();
  await p.mouse.move(rc[1][0] + 20, rc[1][1], { steps: 4 });
  await p.mouse.move(rc[1][0] + 40, rc[1][1], { steps: 4 });
  await p.mouse.up();
  const after = await p.$$eval('.ProseMirror tr:nth-child(2) td', (e) => e.map((c) => Math.round(c.getBoundingClientRect().width)));
  ok(after[0] > before[0] + 25, `двигалась метка первого столбца, а он: ${before[0]} → ${after[0]}`);
  ok(Math.abs(after[2] - before[2]) <= 2, `третий столбец не тронут: ${before[2]} → ${after[2]}`);
  await p.context().close();
});
await test('линейка: таблицу шире листа можно вписать в поля — последняя метка остаётся в видимой части линейки', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const cell = (t) => s.nodes.table_cell.create({ colwidth: [330] }, P(t));
    const tbl = s.nodes.table.create({ borders: true }, [0, 1].map((i) => s.nodes.table_row.create(null, [cell('а' + i), cell('б' + i), cell('в' + i)])));
    E.loadDoc(s.nodes.doc.create(null, [P('х'), tbl, P('у')]), E.getMeta(), 'wide');
  });
  await p.waitForTimeout(400); // даём странице перестроиться, чтобы клик попал в ячейку
  const cb = await (await p.$('.ProseMirror td')).boundingBox();
  await p.mouse.click(cb.x + 10, cb.y + 10);
  await p.waitForSelector('.rc');
  const ruler = await (await p.$('#hruler')).boundingBox();
  const marks = () => p.$$eval('.rc', (e) => e.map((m) => { const r = m.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
  let rc = await marks();
  ok(rc.every((m) => m[0] <= ruler.x + ruler.width), `все метки в пределах линейки: ${JSON.stringify(rc.map((m) => Math.round(m[0])))}`);
  const width = () => p.$eval('.ProseMirror table', (t) => Math.round(t.getBoundingClientRect().width));
  const w0 = await width();
  const last = rc[rc.length - 1];
  await p.mouse.move(last[0], last[1]);
  await p.mouse.down();
  await p.mouse.move(last[0] - 200, last[1], { steps: 6 });
  await p.mouse.move(last[0] - 400, last[1], { steps: 6 });
  await p.mouse.up();
  const w1 = await width();
  ok(w1 < w0 - 300, `таблица стала уже: ${w0} → ${w1}`);
  await p.context().close();
});
await test('плавающая таблица (w:tblpPr): у неё есть значок таблицы, щелчок выделяет все ячейки', async () => {
  const p = await page();
  const doc = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, t ? s.text(t) : undefined);
    const cell = (t) => s.nodes.table_cell.create({ colwidth: [150] }, P(t));
    const tbl = s.nodes.table.create({ borders: true }, [s.nodes.table_row.create(null, [cell('а1'), cell('б1')]), s.nodes.table_row.create(null, [cell('а2'), cell('б2')])]);
    const float = { mode: 'front', side: 'left', hRel: 'page', hOff: 200, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 12, 12] };
    const fr = s.nodes.frame.create({ float, width: null, height: null, border: null, fill: null, pad: [0, 0, 0, 0], kind: 'table' }, [tbl]);
    const src = s.nodes.doc.create(null, [P('Первый'), fr, P('Второй')]);
    // круг через DOCX: плавающая таблица остаётся таблицей в рамке
    E.loadDoc(src, E.getMeta(), 'float');
    const back = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'float'));
    let frames = 0; back.doc.descendants((n) => { if (n.type.name === 'frame' && n.attrs.kind === 'table') frames++; });
    return frames;
  });
  eq(doc, 1, 'после круга DOCX таблица осталась плавающей');
  const cb = await (await p.$('.ProseMirror td')).boundingBox();
  await p.mouse.move(cb.x + 10, cb.y + 10);
  await p.waitForSelector('.tbl-move:not([hidden])');
  const h = await (await p.$('.tbl-move')).boundingBox();
  await p.mouse.click(h.x + h.width / 2, h.y + h.height / 2);
  const sel = await p.evaluate(() => { const s = window.ens.view.state.selection; let n = 0; s.forEachCell?.(() => n++); return { cell: s.constructor.name, n }; });
  eq(sel, { cell: 'CellSelection', n: 4 }, 'выделены все ячейки плавающей таблицы');
  await p.context().close();
});
await test('таблица: щелчок по значку слева над таблицей выделяет всю таблицу', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const cell = (t) => s.nodes.table_cell.create(null, P(t));
    const tbl = s.nodes.table.create({ borders: true }, [s.nodes.table_row.create(null, [cell('А1'), cell('Б1')]), s.nodes.table_row.create(null, [cell('А2'), cell('Б2')])]);
    E.loadDoc(s.nodes.doc.create(null, [P('Первый'), tbl, P('Второй')]), E.getMeta(), 'sel');
  });
  await p.waitForTimeout(400); // даём странице перестроиться, чтобы клик попал в ячейку
  const cb = await (await p.$('.ProseMirror td')).boundingBox();
  await p.mouse.move(cb.x + 10, cb.y + 10);
  await p.waitForSelector('.tbl-move:not([hidden])');
  const h = await (await p.$('.tbl-move')).boundingBox();
  await p.mouse.click(h.x + h.width / 2, h.y + h.height / 2);
  const sel = await p.evaluate(() => { const s = window.ens.view.state.selection; let n = 0; s.forEachCell?.(() => n++); return { cell: s.constructor.name, n }; });
  eq(sel, { cell: 'CellSelection', n: 4 }, 'выделены все 4 ячейки');
  await p.context().close();
});
await test('контекстные меню: текст, выделение, ссылка, рисунок, таблица; меню браузера не показывается', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const P = (c) => s.nodes.paragraph.create(null, c);
    const cell = (t) => s.nodes.table_cell.create(null, P(s.text(t)));
    const link = s.marks.link.create({ href: 'https://example.org/' });
    E.loadDoc(s.nodes.doc.create(null, [
      P([s.text('Обычный текст абзаца. '), s.text('ссылка', [link]), s.text(' и хвост')]),
      P([s.nodes.image.create({ src: png, width: 120, height: 80 })]),
      s.nodes.table.create({ borders: true }, [s.nodes.table_row.create(null, [cell('А1'), cell('Б1')]), s.nodes.table_row.create(null, [cell('А2'), cell('Б2')])]),
      P(s.text('Последний')),
    ]), E.getMeta(), 'ctx');
  }, PNG);
  // Меню WebView отменено (defaultPrevented) везде, кроме полей ввода.
  await p.evaluate(() => { window.__ctxPrevented = []; document.addEventListener('contextmenu', (e) => setTimeout(() => window.__ctxPrevented.push(e.defaultPrevented)), false); });
  const kind = () => p.$eval('.context-menu.ctx-text', (m) => (m.hidden ? 'hidden' : m.dataset.kind));
  const labels = () => p.$$eval('.context-menu.ctx-text button', (b) => b.map((x) => (x.disabled ? '-' : '') + x.querySelector('span').textContent));
  const at = (sel, off = 2) => p.evaluate(({ sel, off }) => {
    const el = window.ens.view.dom.querySelector(sel);
    const t = [...el.childNodes].find((n) => n.nodeType === 3) ?? el.firstChild.firstChild ?? el.firstChild;
    const r = document.createRange(); r.setStart(t, off); r.setEnd(t, off + 1);
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, { sel, off });
  // Текст: курсор встаёт в точку щелчка, «Вырезать» и «Копировать» недоступны.
  let pt = await at('p', 3);
  await p.mouse.click(pt.x, pt.y, { button: 'right' });
  eq(await kind(), 'text', 'меню текста');
  let l = await labels();
  ok(l.includes('-Вырезать') && l.includes('-Копировать') && l.includes('Вставить') && l.includes('Ссылка…'), `пункты текста: ${l}`);
  ok(await p.evaluate(() => window.ens.view.state.selection.from === 4), 'курсор встал в точку щелчка');
  await p.keyboard.press('Escape');
  eq(await kind(), 'hidden', 'Esc закрывает меню');
  // Выделение: щелчок внутри выделения его сохраняет; пункты форматирования.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1, 8))); });
  pt = await at('p', 2);
  await p.mouse.click(pt.x, pt.y, { button: 'right' });
  eq(await kind(), 'selection', 'меню выделения');
  l = await labels();
  ok(l.includes('Вырезать') && l.includes('Полужирный') && l.includes('Очистить форматирование'), `пункты выделения: ${l}`);
  ok(await p.evaluate(() => { const s = window.ens.view.state.selection; return s.from === 1 && s.to === 8; }), 'выделение сохранено');
  // «Полужирный» из меню применяется к выделению.
  await p.click('.context-menu.ctx-text button:has-text("Полужирный")');
  ok(await p.evaluate(() => window.ens.view.state.doc.firstChild.firstChild.marks.some((m) => m.type.name === 'strong')), 'полужирный применён');
  eq(await kind(), 'hidden', 'меню закрылось после команды');
  // Ссылка: открыть, изменить, копировать адрес, удалить.
  const a = await (await p.$('.ProseMirror a')).boundingBox();
  await p.mouse.click(a.x + a.width / 2, a.y + a.height / 2, { button: 'right' });
  ok((await kind()).startsWith('link'), 'меню ссылки');
  l = await labels();
  ok(l.includes('Открыть ссылку') && l.includes('Изменить ссылку…') && l.includes('Удалить ссылку'), `пункты ссылки: ${l}`);
  await p.click('.context-menu.ctx-text button:has-text("Удалить ссылку")');
  ok(await p.evaluate(() => !window.ens.view.dom.querySelector('a') && window.ens.view.state.doc.firstChild.textContent.includes('ссылка')), 'ссылка снята, текст остался');
  // Рисунок: правый щелчок выделяет его; пункты рисунка.
  const im = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox();
  await p.mouse.click(im.x + im.width / 2, im.y + im.height / 2, { button: 'right' });
  eq(await kind(), 'image', 'меню рисунка');
  l = await labels();
  ok(l.includes('Формат рисунка…') && l.includes('За текстом') && l.includes('Удалить рисунок'), `пункты рисунка: ${l}`);
  ok(await p.evaluate(() => window.ens.view.state.selection.node?.type.name === 'image'), 'рисунок выделен');
  await p.click('.context-menu.ctx-text button:has-text("За текстом")');
  ok(await p.evaluate(() => { let f = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') f = n.attrs.float; }); return f?.mode === 'behind'; }), 'обтекание «за текстом» из меню');
  // Таблица: строки и столбцы. Сначала снять выделение рисунка: его рамка (уже «за текстом») может лежать над таблицей.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1))); });
  const td = await (await p.$('.ProseMirror tr:last-child td:last-child')).boundingBox();
  await p.mouse.click(td.x + 10, td.y + td.height / 2, { button: 'right' });
  ok((await kind()).startsWith('table'), `меню таблицы: ${await kind()}`);
  l = await labels();
  ok(l.includes('Вставить строку ниже') && l.includes('Удалить столбец') && l.includes('Свойства таблицы…'), `пункты таблицы: ${l}`);
  // Фоновая служебная транзакция (пересчёт страниц) не закрывает открытое меню.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setMeta('addToHistory', false)); });
  ok((await kind()).startsWith('table'), `меню пережило служебную транзакцию: ${await kind()}`);
  await p.click('.context-menu.ctx-text button:has-text("Вставить строку ниже")');
  eq(await p.$$eval('.ProseMirror tr', (r) => r.length), 3, 'строка добавлена из меню');
  // Клавиатура: Shift+F10, стрелки, Enter.
  await p.keyboard.press('Shift+F10');
  ok((await kind()) !== 'hidden', 'Shift+F10 открывает меню');
  await p.keyboard.press('Escape');
  // Вне листа (лента) меню WebView тоже не показывается; Shift+правый щелчок по тексту — системное (орфография).
  await p.click('#tabs', { button: 'right' });
  await p.click('#status-page', { button: 'right' });
  pt = await at('p', 3);
  await p.keyboard.down('Shift');
  await p.mouse.click(pt.x, pt.y, { button: 'right' });
  await p.keyboard.up('Shift');
  eq(await kind(), 'hidden', 'Shift+правый щелчок: наше меню не открывается');
  await p.waitForTimeout(50);
  const prevented = await p.evaluate(() => window.__ctxPrevented);
  ok(prevented.length >= 8 && prevented.slice(0, -1).every(Boolean) && prevented[prevented.length - 1] === false, `меню WebView: ${JSON.stringify(prevented)}`);
  await p.context().close();
});
await test('вёрстка: в документе из нескольких разделов отступ и выступ абзаца сохраняются, строка не выходит за лист (образец пользователя)', async () => {
  const p = await page();
  // Как в присланном файле: книжный раздел, затем альбомный; абзац «отступ 3 см, выступ 3 см», по ширине,
  // первое слово шире выступа, две табуляции; рядом — абзац с отступом первой строки 1,5 см.
  const r = await p.evaluate(async () => {
    const E = window.ens, s = E.schema;
    const m = E.getMeta();
    const land = { ...m.page, w: m.page.h, h: m.page.w, left: 28.35, right: 35.45 };
    const doc = s.nodes.doc.create(null, [
      s.nodes.paragraph.create(null, s.text('Книжный раздел')),
      s.nodes.section_break.create({ page: land }),
      s.nodes.paragraph.create({ first: 42.5 }, s.text('объёмы топлива')),
      s.nodes.paragraph.create({ indent: 85.05, first: -85.05, align: 'justify' }, s.text('шжроьроьбромьроьь\t\tПриложение: Согласованные объемы')),
      s.nodes.paragraph.create({ indent: -200 }, s.text('Отрицательный отступ больше поля')),
    ]);
    const back = E.importDocx(E.exportDocx(doc, m, 'x'));
    E.loadDoc(back.doc, back.meta, 'x');
    await new Promise((res) => setTimeout(res, 400));
    const ps = [...E.view.dom.querySelectorAll(':scope > p')];
    const papers = [...document.querySelectorAll('.paper')].map((e) => e.getBoundingClientRect());
    const info = (el) => {
      const rg = document.createRange(); rg.selectNodeContents(el);
      const rects = [...rg.getClientRects()];
      const first = Math.min(...rects.map((x) => x.left));
      // По строке, а не по блоку: у первого абзаца раздела сверху отступ до нового листа.
      const y = rects[0].top;
      const paper = papers.find((b) => y >= b.top && y < b.bottom);
      return { first, paperLeft: paper.left, paperW: paper.width };
    };
    return { fuel: info(ps[1]), hang: info(ps[2]), neg: info(ps[3]), firstAttr: back.doc.child(2).attrs.first, k: 4 / 3 };
  });
  const k = r.k;
  // Альбомный лист шире: текст считается от его края; поле 28,35 pt (1 см).
  const marginX = (x) => (x.first - x.paperLeft) / k;
  ok(Math.abs(marginX(r.hang) - 28.35) < 2, `выступ: первая строка у поля (1 см), а не левее: ${marginX(r.hang).toFixed(1)} pt`);
  ok(Math.abs(marginX(r.fuel) - (28.35 + 42.5)) < 2, `отступ первой строки 1,5 см не теряется: ${marginX(r.fuel).toFixed(1)} pt`);
  ok(marginX(r.neg) >= -0.5, `отрицательный отступ не за краем листа: ${marginX(r.neg).toFixed(1)} pt`);
  await p.context().close();
});
await test('табуляция как в Word: стопы через 1,27 см от поля, неявный стоп на выступе; документ не меняется', async () => {
  const p = await page();
  const r = await p.evaluate(async () => {
    const E = window.ens, s = E.schema;
    const P = (a, t) => s.nodes.paragraph.create(a, s.text(t));
    const doc = s.nodes.doc.create(null, [
      P(null, 'а\tб\tв'),
      // Отступ 18 pt: браузер считал бы шаг от отступа, Word — от поля.
      P({ indent: 18 }, 'Слово\tдалее'),
      // Как в образце: отступ 3 см, выступ 3 см, слово шире выступа, две табуляции.
      P({ indent: 85.05, first: -85.05, align: 'justify' }, 'шжроьроьбромьроьь\t\tПриложение'),
      // Короткое слово при выступе: табуляция встаёт на отступ (неявный стоп).
      P({ indent: 85.05, first: -85.05 }, '1.\tПункт'),
    ]);
    E.loadDoc(doc, E.getMeta(), 'tabs');
    await new Promise((res) => setTimeout(res, 600));
    const pt = 3 / 4;
    const ps = [...E.view.dom.querySelectorAll(':scope > p')];
    // Поле — левый край текста страницы: левый край абзаца без отступа.
    const margin = ps[0].getBoundingClientRect().left;
    const ends = ps.map((el) => [...el.querySelectorAll('span.pm-tab')].map((t) => {
      const b = t.getBoundingClientRect();
      return Math.round(((b.right + parseFloat(getComputedStyle(t).marginRight) - margin) * pt) * 10) / 10;
    }));
    // Конец первого слова образца — от него Word считает следующий стоп.
    const t3 = ps[2].querySelector('span.pm-tab').previousSibling ?? ps[2].firstChild;
    const rg = document.createRange(); rg.selectNodeContents(t3);
    const wordEnd = Math.round((rg.getBoundingClientRect().right - margin) * pt * 10) / 10;
    const json = JSON.stringify(E.view.state.doc.toJSON());
    return { ends, wordEnd, same: json === JSON.stringify(doc.toJSON()) };
  });
  const near = (a, b) => Math.abs(a - b) < 1;
  ok(near(r.ends[0][0], 36) && near(r.ends[0][1], 72), `простые табуляции на 36 и 72 pt: ${r.ends[0]}`);
  const onGrid = (x) => { const m = x % 36; return m < 1 || 36 - m < 1; };
  ok(onGrid(r.ends[1][0]), `от поля, а не от отступа (кратно 36 pt): ${r.ends[1]}`);
  // Слово шире выступа (85 pt): табуляции идут на ближайшие стопы сетки 36 pt после конца слова.
  const after = 36 * (Math.floor(r.wordEnd / 36) + 1);
  ok(r.wordEnd > 85 && near(r.ends[2][0], after) && near(r.ends[2][1], after + 36), `образец: слово до ${r.wordEnd} pt, табуляции ${r.ends[2]}, ждём ${after} и ${after + 36}`);
  ok(near(r.ends[3][0], 85.05), `короткий номер при выступе — табуляция до отступа: ${r.ends[3]}`);
  ok(r.same, 'документ не изменился (табуляция — только вид)');
  await p.context().close();
});
await test('демо-документ Word: диаграммы c:chart (столбцы, график, круг) рисуются из кэша данных и открываются для правки', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const list = (doc) => { const out = []; doc.descendants((n) => { if (n.type.name === 'image' && n.attrs.diagram) out.push({ kind: n.attrs.diagram.kind, title: n.attrs.diagram.title, rows: n.attrs.diagram.text.split('\n').length, svg: n.attrs.src.startsWith('data:image/svg+xml') }); }); return out; };
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'demo'));
    return { first: list(a.doc), again: list(b.doc), lossy: a.meta.lossy };
  }, arr);
  eq(r.first.map((x) => [x.kind, x.title]), [['bar', 'Столбчатая: план и факт'], ['line', 'Линейная: два региона'], ['pie', 'Круговая: доли']], 'три диаграммы с названиями');
  ok(r.first[0].rows === 5 && r.first.every((x) => x.svg), `данные: ${r.first[0].rows} строк (заголовок и 4 месяца)`);
  eq(r.again.map((x) => x.kind), ['bar', 'line', 'pie'], 'после круга docx диаграммы на месте и редактируются');
  eq(r.lossy.filter((x) => /диаграмм/.test(x)), [], 'диаграммы Word переносятся целиком: предупреждать не о чем');
});

await test('диаграммы Word: круг открыть-сохранить-открыть — те же части байт в байт; после правки строится новая', async () => {
  const p = await page();
  const r = await p.evaluate((arr) => {
    const E = window.ens, dec = new TextDecoder();
    const src = E.unzip(new Uint8Array(arr));
    const xmls = (f) => Object.keys(f).filter((n) => /^word\/charts\/chart\d+\.xml$/.test(n)).sort().map((n) => dec.decode(f[n]));
    const books = (f) => Object.keys(f).filter((n) => /^word\/embeddings\//.test(n)).sort().map((n) => f[n].join());
    let bytes = new Uint8Array(arr);
    const rounds = [];
    for (let i = 0; i < 2; i++) {
      const a = E.importDocx(bytes);
      bytes = E.exportDocx(a.doc, a.meta, 'x');
      const out = E.unzip(bytes);
      rounds.push({ xml: JSON.stringify(xmls(out)) === JSON.stringify(xmls(src)), books: JSON.stringify(books(out)) === JSON.stringify(books(src)), n: xmls(out).length, pics: Object.keys(out).filter((n) => /^word\/media\/.*\.svg$/.test(n)).length });
    }
    // Правка данных первой диаграммы: старые части не годятся, строится новая с книгой.
    const a = E.importDocx(bytes);
    E.loadDoc(a.doc, a.meta, 'x');
    let done = false;
    E.view.state.doc.descendants((n, pos) => {
      if (done || n.type.name !== 'image' || !n.attrs.diagram) return true;
      done = true;
      E.view.dispatch(E.view.state.tr.setNodeMarkup(pos, undefined, { ...n.attrs, diagram: { type: 'chart', kind: 'bar', title: 'Новая', text: '; Ряд & <1>\nА; 5\nБ; 7,5' } }));
      return false;
    });
    const out = E.unzip(E.exportDocx(E.view.state.doc, E.getMeta(), 'x'));
    const first = dec.decode(out['word/charts/chart1.xml']);
    const rels = dec.decode(out['word/charts/_rels/chart1.xml.rels']);
    const book = E.unzip(out[`word/charts/${/Target="([^"]+)"/.exec(rels)[1]}`.replace('word/charts/../', 'word/')]);
    const back = E.importDocx(E.zip(out));
    const specs = [];
    back.doc.descendants((n) => { if (n.type.name === 'image' && n.attrs.diagram) specs.push(n.attrs.diagram); });
    return {
      rounds, lossy: back.meta.lossy,
      edited: [first.includes('<c:barChart>'), first.includes('Ряд &amp; &lt;1&gt;'), dec.decode(book['xl/worksheets/sheet1.xml']).includes('<v>7.5</v>')],
      spec: [specs[0].title, specs[0].text, !!specs[0].orig, !!specs[1].orig],
      wellFormed: Object.entries(out).filter(([n]) => n.endsWith('.xml') || n.endsWith('.rels')).every(([, b]) => !new DOMParser().parseFromString(dec.decode(b), 'application/xml').querySelector('parsererror')),
    };
  }, fixture('demo-msoffice.docx'));
  for (const x of r.rounds) eq([x.xml, x.books, x.n, x.pics], [true, true, 3, 0], 'части диаграмм как в исходном файле');
  eq(r.edited, [true, true, true], 'новая диаграмма и книга с данными');
  eq(r.spec, ['Новая', '; Ряд & <1>\nА; 5\nБ; 7.5', false, true], 'читается обратно; нетронутые — с исходными частями');
  eq([r.lossy.filter((x) => /диаграмм/.test(x)), r.wellFormed], [[], true], 'без потерь, XML правильный');
  await p.context().close();
});

await test('диаграмма Word: в окне правки есть предупреждение об оформлении; повёрнутая сохраняется картинкой', async () => {
  const p = await page();
  const r = await p.evaluate((arr) => {
    const E = window.ens, a = E.importDocx(new Uint8Array(arr));
    E.loadDoc(a.doc, a.meta, 'x');
    let at = 0;
    E.view.state.doc.descendants((n, pos) => { if (!at && n.type.name === 'image' && n.attrs.diagram) at = pos; });
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at)));
    E.run('diagram.edit');
    const node = E.view.state.doc.nodeAt(at);
    const rotated = E.view.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, rot: 90 }).doc;
    return { charts: Object.keys(E.unzip(E.exportDocx(rotated, E.getMeta(), 'x'))).filter((n) => /^word\/charts\/chart\d+\.xml$/.test(n)).length };
  }, fixture('demo-msoffice.docx'));
  ok((await p.textContent('.graphics-dialog')).includes('оформление'), 'предупреждение в окне');
  eq(r.charts, 2, 'повёрнутая диаграмма — картинкой, остальные диаграммами');
  await p.context().close();
});

await test('docx: диаграмма, которую не умеем (радар), даёт явное предупреждение, а не молчит', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate(async (arr) => {
    const E = window.ens;
    // подменяем тип первой диаграммы на «radarChart» прямо в архиве
    const { unzipSync, zipSync, strFromU8, strToU8 } = await import('/node_modules/fflate/esm/browser.js');
    const files = unzipSync(new Uint8Array(arr));
    const x = strFromU8(files['word/charts/chart1.xml']).replace(/c:barChart/g, 'c:radarChart');
    files['word/charts/chart1.xml'] = strToU8(x);
    const a = E.importDocx(zipSync(files));
    return a.meta.lossy;
  }, arr);
  ok(r.some((x) => /диаграммы типа «radar»/.test(x)), `явное предупреждение: ${JSON.stringify(r)}`);
});

await test('версия: один номер — из package.json в «О программе», в tauri.conf.json и в Cargo.toml', async () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const conf = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
  eq(conf, '../package.json', 'tauri.conf.json берёт версию из package.json');
  for (const f of ['src-tauri/Cargo.toml', 'redos7/Cargo.toml']) {
    const m = /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(join(root, f), 'utf8'));
    eq(m?.[1], pkg, `${f}: версия совпадает с package.json`);
  }
  const p = await page();
  await p.click('.tab.file');
  await p.waitForSelector('.text-backstage:not([hidden]) .bs-about');
  ok((await p.$eval('.text-backstage .bs-about', (a) => a.textContent)).includes(`ENS-Text ${pkg}`), 'меню «Файл» показывает версию из package.json');
  await p.context().close();
});
await test('скрытые символы: Ctrl+* показывает ¶ · ° ↵, вёрстка и документ не меняются, при печати не видны', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (c) => s.nodes.paragraph.create(null, c);
    E.loadDoc(s.nodes.doc.create(null, [
      P([s.text('Один два\tтри'), s.nodes.hard_break.create(), s.text('№ 5')]),
      P(),
      P(s.text('Длинный абзац для проверки переносов строк, который не должен сдвинуться от знаков. '.repeat(3))),
    ]), E.getMeta(), 'marks');
  });
  await p.waitForTimeout(400);
  // Положение каждой буквы текста (по текстовым узлам): знаки не должны сдвигать ни одну.
  const geom = () => p.evaluate(() => {
    const out = [];
    const d = window.ens.view.dom, o = d.getBoundingClientRect();
    const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
    let n = 0;
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (t.parentElement.closest('.hm-w')) continue;
      for (let i = 0; i < t.length; i++, n++) {
        if (n % 7) continue;
        const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
        const b = r.getBoundingClientRect(); out.push([Math.round((b.left - o.left) * 2) / 2, Math.round((b.top - o.top) * 2) / 2]);
      }
    }
    return out;
  });
  const before = await geom();
  const doc0 = await p.evaluate(() => JSON.stringify(window.ens.view.state.doc.toJSON()));
  await p.click('.ProseMirror');
  await p.keyboard.press('Control+Shift+Digit8');
  await p.waitForTimeout(300);
  const r = await p.evaluate(() => {
    const d = window.ens.view.dom;
    const content = (sel) => [...d.querySelectorAll(sel)].map((e) => getComputedStyle(e, '::after').content);
    return {
      on: d.classList.contains('show-marks'),
      para: content('.hm-para'), sp: content('.hm-sp'), nb: content('.hm-nb'), tab: content('span.pm-tab'), br: content('.hm-br'),
    };
  });
  ok(r.on, 'режим включён');
  eq(r.para, ['"¶"', '"¶"', '"¶"'], '¶ в конце каждого абзаца, и пустого тоже');
  ok(r.sp.length >= 10 && r.sp.every((c) => c === '"·"'), `· на пробелах: ${r.sp.length}`);
  eq(r.nb, ['"°"'], '° на неразрывном пробеле');
  eq(r.tab, ['""'], 'на табуляции линия со стрелкой (::after, ::before)');
  eq(r.br, ['"↵"'], '↵ на разрыве строки');
  const after = await geom();
  // Допуск 1 px: обёртки пробелов меняют субпиксельную расстановку, но не строки.
  ok(after.length === before.length && after.every((q, i) => Math.abs(q[0] - before[i][0]) <= 1 && q[1] === before[i][1]), 'буквы на своих местах, строки не перенеслись иначе');
  eq(await p.evaluate(() => JSON.stringify(window.ens.view.state.doc.toJSON())), doc0, 'документ не изменился');
  ok(await p.$eval('[data-command="view.marks"]', (b) => b.classList.contains('on')), 'кнопка ¶ на ленте нажата');
  // Ввод при включённых знаках: новые пробелы тоже с точкой.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1))); });
  await p.keyboard.type('А Б ');
  ok((await p.$$('.ProseMirror .hm-sp')).length >= r.sp.length + 2, 'знаки появляются на новых пробелах');
  // Печать: знаков не видно.
  await p.emulateMedia({ media: 'print' });
  const printed = await p.evaluate(() => [...document.querySelectorAll('.ProseMirror .hm-para, .ProseMirror .hm-sp')].slice(0, 3).map((e) => e.classList.contains('hm-para') ? getComputedStyle(e).display : getComputedStyle(e, '::after').content));
  ok(printed.every((x) => x === 'none'), `при печати знаков нет: ${printed}`);
  await p.emulateMedia({ media: 'screen' });
  // Выбор запоминается; повторное нажатие выключает.
  await p.reload();
  await p.waitForFunction(() => window.ens);
  ok(await p.evaluate(() => window.ens.view.dom.classList.contains('show-marks')), 'после перезапуска знаки снова видны');
  // Окно восстановления несохранённого документа — закрываем.
  if (await p.$('#dialog:not([hidden])')) { await p.keyboard.press('Escape'); await p.waitForSelector('#dialog', { state: 'hidden' }); }
  await p.click('.ProseMirror');
  await p.keyboard.press('Control+Shift+Digit8');
  ok(await p.evaluate(() => !window.ens.view.dom.classList.contains('show-marks') && !document.querySelector('.hm-para')), 'выключено');
  await p.context().close();
});
await test('демо-документ Word: свои позиции табуляции и заполнители (w:tabs) читаются, рисуются и сохраняются', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const tabsOf = (doc) => { const out = []; doc.descendants((n) => { if (n.type.name === 'paragraph' && n.attrs.tabs) out.push([n.textContent.slice(0, 14), n.attrs.tabs]); }); return out; };
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'demo'));
    E.loadDoc(a.doc, a.meta, 'demo');
    return { first: tabsOf(a.doc), again: tabsOf(b.doc) };
  }, arr);
  ok(r.first.length >= 2, `абзацев со своими позициями: ${r.first.length}`);
  ok(r.first.some(([t, ts]) => t.startsWith('Табуляции') && ts.length === 3 && ts[0].l === 'dot' && ts[1].k === 'c' && ts[2].k === 'r'), 'три стопа: левый с точками, по центру, правый');
  eq(r.again, r.first, 'после круга docx позиции те же');
  await p.waitForTimeout(1200);
  const g = await p.evaluate(() => {
    const para = (pre) => [...document.querySelectorAll('.ProseMirror p')].find((q) => q.textContent.startsWith(pre));
    const t = para('Табуляции');
    const toc = para('Оглавление');
    const leaders = t ? [...t.querySelectorAll('span.pm-lead')].map((e) => e.dataset.leader) : [];
    const endOf = (el) => { const rg = document.createRange(); rg.selectNodeContents(el); const rs = [...rg.getClientRects()]; return Math.max(...rs.map((q) => q.right)); };
    return { leaders, tocLead: toc ? toc.querySelectorAll('span.pm-lead[data-leader="dot"]').length : -1, tocRight: toc ? endOf(toc) - toc.getBoundingClientRect().left : 0, tocW: toc ? toc.getBoundingClientRect().width : 0 };
  });
  eq(g.leaders, ['dot', 'hy', 'us'], 'заполнители: точки, дефисы, подчёркивание');
  ok(g.tocLead === 1, `в «оглавлении» точки до номера: ${g.tocLead}`);
  ok(g.tocRight > 440 * 4 / 3 && g.tocRight < 460 * 4 / 3, `номер страницы у правого стопа (≈453 pt): ${Math.round(g.tocRight)} px`);
});

await test('табуляция из DOCX: позиции стиля складываются со своими, clear, decimal, bar и шаг по умолчанию переживают круг', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const files = E.unzip(E.exportDocx(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('X\t12,5'))]), E.getMeta(), 'x'));
    const enc = new TextEncoder(), dec = new TextDecoder();
    const edit = (n, f) => { files[n] = enc.encode(f(dec.decode(files[n]))); };
    const tab = (v, pos) => `<w:tab w:val="${v}" w:pos="${pos}"/>`;
    edit('word/styles.xml', (x) => x.replace('</w:styles>', `<w:style w:type="paragraph" w:styleId="Base"><w:name w:val="Base"/><w:pPr><w:tabs>${tab('left', 1000)}${tab('right', 8000)}</w:tabs></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Child"><w:name w:val="Child"/><w:basedOn w:val="Base"/><w:pPr><w:tabs>${tab('center', 4000)}</w:tabs></w:pPr></w:style></w:styles>`));
    edit('word/document.xml', (x) => x.replace('<w:p>', `<w:p><w:pPr><w:pStyle w:val="Child"/><w:tabs>${tab('clear', 1000)}${tab('decimal', 5000)}${tab('bar', 6000)}</w:tabs></w:pPr>`));
    edit('word/settings.xml', (x) => x.replace(/<w:defaultTabStop w:val="\d+"\/>/, '<w:defaultTabStop w:val="708"/>'));
    const a = E.importDocx(E.zip(files));
    const bytes = E.exportDocx(a.doc, a.meta, 'x');
    const b = E.importDocx(bytes);
    E.loadDoc(b.doc, b.meta, 'x');
    return { a: a.doc.firstChild.attrs.tabs, b: b.doc.firstChild.attrs.tabs, step: [a.meta.tabStep, b.meta.tabStep] };
  });
  eq(r.a.map((t) => [t.p, t.k]), [[200, 'c'], [250, 'd'], [300, 'b'], [400, 'r']], 'позиции: стили + свои − clear');
  eq(r.b, r.a, 'после круга те же');
  eq(r.step, [35.4, 35.4], 'шаг по умолчанию');
  await p.waitForTimeout(800);
  const x = await p.evaluate(() => {
    const q = document.querySelector('.ProseMirror p'), t = q.lastChild, rg = document.createRange();
    const w = document.createTreeWalker(q, NodeFilter.SHOW_TEXT);
    let n; while ((n = w.nextNode()) && !n.textContent.includes(',')) ;
    rg.setStart(n, n.textContent.indexOf(',')); rg.setEnd(n, n.textContent.indexOf(',') + 1);
    return { at: rg.getBoundingClientRect().left - q.getBoundingClientRect().left };
  });
  // Первый стоп после «X» — центр (200 pt): «12,5» по центру, поэтому запятая у 200 pt.
  ok(Math.abs(x.at - 200 * 4 / 3) < 20, `центр: ${x.at}`);
  await p.evaluate(() => { const E = window.ens, v = E.view; const n = v.state.doc.firstChild; v.dispatch(v.state.tr.setNodeMarkup(0, undefined, { ...n.attrs, tabs: [{ p: 250, k: 'd', l: 'none' }] })); });
  await p.waitForTimeout(800);
  const d = await p.evaluate(() => {
    const q = document.querySelector('.ProseMirror p'), rg = document.createRange();
    const w = document.createTreeWalker(q, NodeFilter.SHOW_TEXT);
    let n; while ((n = w.nextNode()) && !n.textContent.includes(',')) ;
    rg.setStart(n, n.textContent.indexOf(',')); rg.setEnd(n, n.textContent.indexOf(',') + 1);
    return rg.getBoundingClientRect().left - q.getBoundingClientRect().left;
  });
  ok(Math.abs(d - 250 * 4 / 3) < 2, `запятая на стопе по разделителю: ${d}`);
});

await test('демо-документ Word: эффекты символов (прописные, малые прописные, тень, контур, рельеф, гравировка) читаются, видны и сохраняются', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const fxs = (doc) => { const out = new Set(); doc.descendants((n) => { if (n.isText) for (const m of n.marks) if (m.type.name === 'textStyle' && m.attrs.fx) for (const x of m.attrs.fx.split(' ')) out.add(x); }); return [...out].sort(); };
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'demo'));
    E.loadDoc(a.doc, a.meta, 'demo');
    return { first: fxs(a.doc), again: fxs(b.doc) };
  }, arr);
  eq(r.first, ['caps', 'emboss', 'imprint', 'outline', 'shadow', 'smallcaps'], 'все шесть эффектов прочитаны');
  eq(r.again, r.first, 'после круга docx те же');
  await p.waitForTimeout(800);
  const css = await p.evaluate(() => {
    const get = (fx) => { const e = document.querySelector(`.ProseMirror span[data-fx~="${fx}"]`); if (!e) return null; const c = getComputedStyle(e); return { tt: c.textTransform, fv: c.fontVariantCaps, sh: c.textShadow, st: c.webkitTextStrokeWidth, fill: c.webkitTextFillColor }; };
    return { caps: get('caps'), small: get('smallcaps'), shadow: get('shadow'), outline: get('outline'), emboss: get('emboss'), imprint: get('imprint') };
  });
  ok(css.caps && css.caps.tt === 'uppercase', `прописные: ${JSON.stringify(css.caps)}`);
  ok(css.small && /small-caps/.test(css.small.fv), `малые прописные: ${JSON.stringify(css.small)}`);
  ok(css.shadow && css.shadow.sh !== 'none', 'тень');
  ok(css.outline && parseFloat(css.outline.st) > 0 && /0, 0, 0, 0|transparent/.test(css.outline.fill), `контур: ${JSON.stringify(css.outline)}`);
  ok(css.emboss && css.emboss.sh !== 'none' && css.imprint && css.imprint.sh !== 'none' && css.emboss.sh !== css.imprint.sh, 'рельеф и гравировка разные');
});

await test('odt и rtf: эффекты символов (прописные, малые прописные, тень, контур, рельеф, гравировка) пишутся и читаются', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const run = (t, fx) => s.text(t, [s.marks.textStyle.create({ fx })]);
    const doc = s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [run('а', 'caps shadow'), run('б', 'smallcaps outline'), run('в', 'emboss'), run('г', 'imprint')])]);
    E.loadDoc(doc, E.getMeta(), 'fx');
    const fxs = (d) => { const out = []; d.descendants((n) => { if (n.isText) { const m = n.marks.find((x) => x.type.name === 'textStyle'); out.push(m?.attrs.fx ?? null); } }); return out; };
    const res = {};
    for (const [fmt, name] of [['odt', 'T.odt'], ['rtf', 'T.rtf']]) { const b = E.openAny(E.exportBytes(fmt, 'T'), name); res[fmt] = fxs(b.doc).map((x) => (x ? x.split(' ').sort().join(' ') : x)); }
    return res;
  });
  const want = ['caps shadow', 'outline smallcaps', 'emboss', 'imprint'];
  eq(r.odt, want, 'odt: эффекты после круга');
  eq(r.rtf, want, 'rtf: эффекты после круга');
});

await test('словарь: фамилия Едренников во всех формах не проверяется; свои слова — окно и контекстное меню', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    E.loadDoc(s.nodes.doc.create(null, [
      P('Едренников, Едренникову, Едренниковой, Едренниковыми и едренникова — все формы.'),
      P('Слово Зюзюкинцев проверяется, пока его нет в словаре.'),
    ]), E.getMeta(), 'dict');
  });
  await p.waitForTimeout(200);
  const ok1 = () => p.$$eval('.ProseMirror .dict-word[spellcheck="false"]', (a) => a.map((x) => x.textContent));
  eq(await ok1(), ['Едренников', 'Едренникову', 'Едренниковой', 'Едренниковыми', 'едренникова'], 'встроенные формы фамилии не проверяются');
  // Контекстное меню: «Добавить в словарь» для слова под курсором.
  const pt = await p.evaluate(() => {
    const t = window.ens.view.dom.querySelectorAll('p')[1].firstChild;
    const i = t.textContent.indexOf('Зюзюкинцев') + 3;
    const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await p.mouse.click(pt.x, pt.y, { button: 'right' });
  await p.click('.context-menu.ctx-text button:has-text("Добавить «Зюзюкинцев» в словарь")');
  ok((await ok1()).includes('Зюзюкинцев'), 'слово из меню больше не проверяется');
  // Набор новой формы: тоже из словаря (фамилия на -ев — добавлены все формы).
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.insertText(' Зюзюкинцевым', E.view.state.doc.content.size - 1)); });
  ok((await ok1()).includes('Зюзюкинцевым'), 'форма фамилии тоже в словаре');
  // Окно «Словарь»: свои слова, удаление, добавление без форм.
  await p.evaluate(() => window.ens.run('review.dictionary'));
  await p.waitForSelector('#dialog .dict-list');
  ok((await p.$$eval('#dialog .dict-row span', (a) => a.map((x) => x.textContent))).includes('Зюзюкинцева'), 'в окне видны добавленные формы');
  await p.fill('#dialog input[type=text]', 'ЕНСОфис');
  await p.keyboard.press('Enter');
  ok((await p.$$eval('#dialog .dict-row span', (a) => a.map((x) => x.textContent))).includes('ЕНСОфис'), 'слово добавлено из окна');
  await p.click('#dialog .dict-row:has-text("Зюзюкинцев") >> nth=0 >> button');
  await p.keyboard.press('Escape');
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('ens.proof.words')));
  ok(saved.includes('ЕНСОфис') && !saved.includes('Зюзюкинцев'), `словарь сохранён у пользователя: ${saved.length} слов`);
  ok(!(await ok1()).includes('Зюзюкинцев'), 'удалённое слово снова проверяется');
  eq(await p.evaluate(() => window.ens.view.state.doc.textContent.includes('Зюзюкинцевым')), true, 'текст документа не тронут');
  await p.context().close();
});
await test('орфография: подчёркивание, варианты замены в меню, отмена, «Пропустить», выключение; колонтитул', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (...t) => s.nodes.paragraph.create(null, t);
    E.loadDoc(s.nodes.doc.create(null, [
      P(s.text('Инжинер проверил оборудование, РСУ-3 и 1С не трогаем. We recieved it.')),
      P(s.text('Грфик ', [s.marks.strong.create()]), s.text('согласован, Едренников.')),
    ]), E.getMeta(), 'spell');
  });
  const list = () => p.evaluate(() => window.ens.misspelled());
  await p.waitForFunction(() => window.ens.misspelled().length === 3, null, { timeout: 15000 });
  eq(await list(), ['Инжинер', 'recieved', 'Грфик'], 'ошибки на двух языках, фамилия из словаря и обозначения не подчёркнуты');
  eq(await p.evaluate(() => [CSS.highlights.get('ens-spell')?.size, window.ens.view.dom.getAttribute('spellcheck')]), [3, 'false'], 'подсветка есть, проверка браузера выключена');
  const pointOf = (word) => p.evaluate((w) => {
    const walker = document.createTreeWalker(window.ens.view.dom, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.data.indexOf(w);
      if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i + 1); r.setEnd(n, i + 2);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    return null;
  }, word);
  const click = async (word, button) => { const pt = await pointOf(word); await p.mouse.click(pt.x, pt.y, { button: 'right' }); await p.click(`.context-menu.ctx-text button:has-text("${button}")`); };
  await click('Грфик', 'График');
  ok((await text(p)).includes('График согласован'), 'слово заменено, заглавная сохранена');
  eq(await p.evaluate(() => window.ens.view.state.doc.child(1).child(0).marks.map((m) => m.type.name)), ['strong'], 'жирный остался');
  await p.keyboard.press('Control+KeyZ');
  ok((await text(p)).includes('Грфик'), 'замена отменяется');
  await click('Инжинер', 'Пропустить слово');
  await p.waitForFunction(() => !window.ens.misspelled().includes('Инжинер'));
  await click('recieved', 'Добавить «recieved» в словарь');
  await p.waitForFunction(() => !window.ens.misspelled().includes('recieved'));
  // Набираемое слово не подчёркивается, пока курсор в нём.
  await p.evaluate(() => { const v = window.ens.view; v.focus(); v.dispatch(v.state.tr.setSelection(window.ens.pm.TextSelection.atEnd(v.state.doc))); });
  await p.keyboard.type(' ошиибка');
  await p.waitForTimeout(600);
  ok(!(await list()).includes('ошиибка'), 'слово под курсором ещё не подчёркнуто');
  await p.keyboard.type(' ');
  await p.waitForFunction(() => window.ens.misspelled().includes('ошиибка'));
  await p.evaluate(() => window.ens.run('review.spelling'));
  await p.waitForFunction(() => !CSS.highlights.has('ens-spell'));
  eq(await p.evaluate(() => window.ens.view.dom.getAttribute('spellcheck')), 'true', 'выключено: проверяет браузер');
  await p.evaluate(() => window.ens.run('review.spelling'));
  await p.waitForFunction(() => CSS.highlights.has('ens-spell'));
  await p.context().close();
});
await test('проверка по кнопке: правила без модуля, исправление из меню, чужой файл не подключается', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Договор должен подписыватся обеими сторонами. ');
  await p.evaluate(() => window.ens.run('review.punctuation'));
  await p.waitForSelector('.ens-check button:text("Подключить модуль")');
  ok((await p.textContent('.ens-check')).includes('Найдено мест: 1'), 'правило сработало без модуля');
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('.ens-check button:text("Подключить модуль")')]);
  await chooser.setFiles({ name: 'x.ensmod', mimeType: 'application/octet-stream', buffer: Buffer.from('не модуль') });
  await p.waitForFunction(() => document.querySelector('.ens-check [data-f=note]').textContent.includes('Файл не подходит'));
  ok(true, 'чужой файл отклонён');
  await p.click('.ens-check button:text("Закрыть")');
  await p.waitForFunction(() => CSS.highlights.get('ens-hint')?.size === 1);
  const pt = await p.evaluate(() => { const r = [...CSS.highlights.get('ens-hint')][0].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await p.mouse.click(pt.x, pt.y, { button: 'right' });
  await p.click('.context-menu.ctx-text button:has-text("подписываться")');
  ok((await text(p)).includes('должен подписываться обеими'), 'исправлено из меню');
  await p.waitForFunction(() => !CSS.highlights.has('ens-hint'));
  // Настоящий модуль в репозитории не хранится: проверяется, только если указан путь к файлу.
  if (process.env.ENS_COMMAS_MODULE) {
    await p.keyboard.press('Control+End');
    await p.keyboard.type('Мы считаем что проект готов. ');
    await p.evaluate(() => window.ens.run('review.punctuation'));
    const [c] = await Promise.all([p.waitForEvent('filechooser'), p.click('.ens-check button:text("Подключить модуль")')]);
    await c.setFiles(process.env.ENS_COMMAS_MODULE);
    await p.waitForSelector('.ens-check button:text("Отключить модуль")', { timeout: 60000 });
    ok((await p.textContent('.ens-check')).includes('Найдено мест: 1'), 'модуль нашёл пропущенную запятую');
    await p.click('.ens-check button:text("Закрыть")');
  }
  await p.context().close();
});
await test('меню «Файл» как в ENS-Table: разделы, шаблоны плитками, параметры, «Закрыть», авторство и лицензия', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Черновик');
  // Alt+F открывает меню на «Сведениях».
  await p.keyboard.press('Alt+KeyF');
  await p.waitForSelector('.text-backstage:not([hidden])');
  const nav = await p.$$eval('.text-backstage .bs-nav button[data-go]', (b) => b.map((x) => x.textContent.trim()).filter(Boolean));
  eq(nav, ['Сведения', 'Создать', 'Открыть', 'Сохранить', 'Сохранить как', 'Печать', 'Закрыть', 'Параметры'], 'разделы как в ENS-Table');
  ok((await p.$eval('.text-backstage .bs-body h2', (h) => h.textContent)).includes('есть несохранённые изменения'), 'сведения: несохранённые изменения');
  ok(/Слов: 1/.test(await p.$eval('.text-backstage .bs-body', (b) => b.textContent)) || /слов: 1/.test(await p.$eval('.text-backstage .bs-body', (b) => b.textContent)), 'сведения: число слов');
  const about = await p.$eval('.text-backstage .bs-about', (a) => a.textContent);
  ok(about.includes('Едренников') && about.includes('AGPL-3.0-or-later'), `авторство и лицензия: ${about}`);
  // Создать: пустой документ и все встроенные шаблоны плитками.
  await p.click('.text-backstage [data-go="new"]');
  const tiles = await p.$$eval('.text-backstage .bs-tile', (b) => b.map((x) => x.textContent.trim()));
  ok(tiles[0] === 'Новый документ' && tiles.includes('Письмо') && tiles.includes('Приказ') && tiles.length >= 10, `плитки: ${tiles}`);
  await p.click('.text-backstage .bs-tile:has-text("Письмо")');
  // Документ не сохранён: сначала вопрос.
  await p.waitForSelector('#dialog:not([hidden]) button.danger');
  await p.click('#dialog button.danger');
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.length > 50);
  ok(await p.$('.text-backstage[hidden]'), 'меню закрылось');
  ok(!(await p.evaluate(() => window.ens.view.state.doc.textContent.includes('Черновик'))), 'создан документ из шаблона «Письмо»');
  // Параметры: имя автора, напоминание, типограф — сохраняются в настройках.
  await p.keyboard.press('Alt+KeyF');
  await p.click('.text-backstage [data-go="options"]');
  await p.fill('.text-backstage input[data-set="userName"]', 'Тестов Т. Т.');
  await p.press('.text-backstage input[data-set="userName"]', 'Tab');
  await p.fill('.text-backstage input[data-set="saveReminderMinutes"]', '25');
  await p.press('.text-backstage input[data-set="saveReminderMinutes"]', 'Tab');
  const live0 = await p.$eval('.text-backstage input[data-set="liveQuotes"]', (c) => c.checked);
  await p.click('.text-backstage input[data-set="liveQuotes"]');
  const marks = await p.$('.text-backstage input[data-set="view.marks"]');
  ok(marks, 'скрытые знаки — в параметрах');
  await marks.click();
  const st = await p.evaluate(() => {
    const raw = Object.keys(localStorage).map((k) => localStorage.getItem(k)).join(' ');
    return { name: raw.includes('Тестов Т. Т.'), rem: /"saveReminderMinutes":25/.test(raw), live: localStorage.getItem('ens-text.liveQuotes'), marks: window.ens.view.dom.classList.contains('show-marks') };
  });
  ok(st.name && st.rem, `имя и напоминание сохранены: ${JSON.stringify(st)}`);
  eq(st.live, live0 ? '0' : '1', 'типограф переключён');
  ok(st.marks, 'скрытые знаки включены из параметров');
  // Открыть: в браузере — «Обзор…» и пояснение, без путей.
  await p.click('.text-backstage [data-go="open"]');
  ok((await p.$$('.text-backstage .bs-wide')).length >= 1, 'кнопка «Обзор…»');
  // «Закрыть»: документ закрывается, остаётся пустой.
  await p.click('.text-backstage [data-go="close"]');
  await p.waitForSelector('#dialog:not([hidden]) button.danger');
  await p.click('#dialog button.danger');
  await p.waitForFunction(() => window.ens.view.state.doc.textContent === '');
  ok(await p.$('.text-backstage[hidden]'), 'меню закрылось после «Закрыть»');
  await p.context().close();
});
await test('шаблоны: каждый встроенный шаблон создаётся без ошибок (письмо, приказ, акт, протокол без даты)', async () => {
  const p = await page();
  const r = await p.evaluate(async () => {
    const { builtInTemplates } = await import('/src/templates.ts');
    return builtInTemplates().map((t) => { try { const b = t.build(); b.doc.check(); return [t.id, b.doc.textContent.length > 0 || t.id.startsWith('blank')]; } catch (e) { return [t.id, String(e.message)]; } });
  });
  for (const [id, res] of r) ok(res === true, `шаблон ${id}: ${res}`);
  ok(r.length >= 9, `шаблонов: ${r.length}`);
  await p.context().close();
});
await test('шаблон «Письмо на бланке»: поля, шапка-таблица, шрифты, исполнитель внизу первого листа, DOCX', async () => {
  const p = await page();
  await p.keyboard.press('Alt+KeyF');
  await p.click('.text-backstage [data-go="new"]');
  await p.click('.text-backstage .bs-tile:has-text("Письмо на бланке")');
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('Исполнитель:'));
  await p.waitForTimeout(600);
  const r = await p.evaluate(() => {
    const E = window.ens, d = E.view.state.doc, m = E.getMeta();
    const t = d.firstChild;
    const cells = []; t.descendants((n) => { if (n.type.name === 'table_cell') cells.push(n.textContent); });
    const marks = (text) => { let out = null; d.descendants((n) => { if (n.isText && n.text.includes(text) && !out) out = n.marks.map((x) => x.type.name + (x.attrs.size ? ':' + x.attrs.size : '')); }); return out; };
    const paraOf = (text) => { let a = null; d.descendants((n) => { if (n.type.name === 'paragraph' && n.textContent.startsWith(text) && !a) a = n.attrs; }); return a; };
    // Низ блока «Исполнитель» и низ текста первой страницы.
    const sheet = document.getElementById('sheet').getBoundingClientRect();
    const last = E.view.dom.lastElementChild.getBoundingClientRect();
    const box = E.pageBoxes()[0];
    const limit = box.top + box.H - box.eff.bottom * E.PX;
    const lineH = E.view.dom.lastElementChild.getBoundingClientRect().height;
    return {
      page: [m.page.top, m.page.bottom, m.page.left, m.page.right].map((x) => Math.round(x / 28.3465 * 100) / 100),
      font: [m.defaults.font, m.defaults.size],
      cols: cells.length, logo: cells[0], middle: cells[1], addr: cells[2],
      addrMarks: marks('Генеральному директору'), subj: marks('О выплате премии'), appeal: marks('Уважаемый'),
      bodyFirst: paraOf('[Основной текст')?.first, attach: paraOf('Приложение:')?.first, item: paraOf('1. ')?.first,
      sign: marks('[Должность]'),
      gap: limit - (last.bottom - sheet.top), lineH, pages: E.pageCount(),
      lastText: d.lastChild.textContent,
      docx: (() => { const b = E.importDocx(E.exportDocx(d, m, 'x')); return [b.doc.childCount === d.childCount, b.meta.lossy.length]; })(),
    };
  });
  eq(r.page, [2, 2, 2.5, 1.5], 'поля: верх 2, низ 2, лево 2,5, право 1,5 см');
  eq(r.font, ['Times New Roman', 14], 'Times New Roman 14');
  eq(r.cols, 3, 'шапка — таблица на 3 столбца');
  ok(r.logo.includes('Логотип') && r.middle === '' && r.addr.startsWith('Генеральному директору'), `ячейки: ${r.logo} | ${r.middle} | ${r.addr}`);
  eq(r.addrMarks, ['strong'], 'адресат жирный');
  ok(r.subj.includes('em') && r.subj.includes('textStyle:12'), `тема курсивом 12: ${r.subj}`);
  ok(r.appeal.includes('strong'), 'обращение жирным');
  ok(Math.abs(r.bodyFirst - 35.4) < 0.1 && r.attach == null && Math.abs(r.item - 35.4) < 0.1, `абзацы 1,25 см, «Приложение» без отступа: ${r.bodyFirst} ${r.attach} ${r.item}`);
  ok(r.sign.includes('strong'), 'должность подписанта жирным');
  eq(r.pages, 1, 'одна страница');
  ok(r.gap >= -1 && r.gap < r.lineH + 2, `исполнитель в последних строках листа: до низа ${r.gap.toFixed(1)} px при строке ${r.lineH.toFixed(1)} px`);
  ok(r.lastText.includes('(000)'), 'последняя строка — телефон исполнителя');
  ok(r.docx[0], 'DOCX туда и обратно: блоки на месте');
  await p.context().close();
});
await test('лента как в Word: одна высота на всех вкладках, крупные значки, списки показывают шрифт после смены вкладки', async () => {
  const p = await page();
  const heights = new Set();
  // Контекстные вкладки (рисунок, фигура, таблица) скрыты, пока нет выделения: здесь проверяются обычные вкладки.
  const tabs = await p.$$eval('#tabs .tab:not(.file):not([hidden])', (t) => t.map((x) => x.textContent));
  for (const name of tabs) {
    await p.click(`#tabs .tab:text-is("${name}")`);
    const r = await p.evaluate(() => {
      const rb = document.getElementById('ribbon');
      // Кнопки внутри ленты не наезжают друг на друга.
      const boxes = [...rb.querySelectorAll('.btn, .ribbon-select')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
      let overlap = 0;
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 2 && h > 2) overlap++;
      }
      const large = rb.querySelector('.btn.large svg');
      return { h: Math.round(rb.getBoundingClientRect().height), overlap, large: large ? Math.round(large.getBoundingClientRect().width) : null, clipped: [...rb.querySelectorAll('.btn, .ribbon-select')].some((e) => e.getBoundingClientRect().bottom > rb.getBoundingClientRect().bottom + 1) };
    });
    heights.add(r.h);
    eq(r.overlap, 0, `вкладка «${name}»: кнопки не наезжают`);
    ok(!r.clipped, `вкладка «${name}»: ничего не обрезано снизу`);
    if (r.large != null) eq(r.large, 32, `вкладка «${name}»: крупные значки 32 px`);
  }
  eq(heights.size, 1, `лента одной высоты: ${[...heights]}`);
  await p.click('#tabs .tab:text-is("Главная")');
  eq(await p.$eval('select[data-command="format.fontName"]', (s) => s.value), 'Times New Roman', 'после смены вкладки список шрифтов показывает шрифт документа');
  eq(await p.$eval('select[data-command="format.fontSize"]', (s) => s.value), '12', 'и размер');
  await p.context().close();
});

await test('выбор шрифта: образец своим начертанием, кириллица и аналог, поиск, применение к выделению', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Пример текста');
  await p.keyboard.press('Control+KeyA');
  await p.click('select[data-command="format.fontName"]');
  await p.waitForSelector('.font-picker .fp-row');
  const rows = await p.$$eval('.font-picker .fp-row', (r) => r.map((x) => ({ font: x.dataset.font, family: x.querySelector('.fp-name').style.fontFamily, tags: [...x.querySelectorAll('.fp-tag')].map((t) => t.textContent) })));
  const tnr = rows.find((r) => r.font === 'Times New Roman');
  ok(tnr && tnr.family.includes('Times New Roman') && tnr.family.includes('Tinos'), `имя показано своим шрифтом (с аналогом): ${tnr?.family}`);
  ok(tnr.tags.includes('кириллица'), `Times New Roman: кириллица: ${tnr.tags}`);
  ok(rows.every((r) => r.tags.length >= 1), 'у каждого шрифта есть пометка');
  // Шрифты системы находятся сами, без окна разрешения (queryLocalFonts не вызывается).
  const heads = await p.$$eval('.font-picker .fp-head', (h) => h.map((x) => x.textContent));
  ok(heads.includes('Шрифты системы'), `раздел «Шрифты системы» сразу: ${heads}`);
  ok(rows.some((r) => r.font === 'DejaVu Sans'), 'найден установленный DejaVu Sans');
  ok(!rows.some((r) => r.font === 'Segoe Fluent Icons'), 'неустановленные шрифты каталога не показаны');
  eq(await p.$eval('.font-picker .fp-more', (b) => b.textContent), 'Найти остальные шрифты…', 'полный список — только по кнопке');
  // Поиск: несуществующий шрифт — «нет в системе», но выбрать можно.
  await p.fill('.font-picker .fp-search', 'Нетакогошрифта');
  const missing = await p.$$eval('.font-picker .fp-row', (r) => r.map((x) => [x.dataset.font, x.textContent]));
  ok(missing.length === 1 && missing[0][1].includes('нет в системе'), `неизвестный шрифт: ${JSON.stringify(missing)}`);
  await p.fill('.font-picker .fp-search', 'arial');
  await p.keyboard.press('Enter');
  ok(!(await p.$('.font-picker')), 'окно закрылось после выбора');
  const font = await p.evaluate(() => { let f = null; window.ens.view.state.doc.descendants((n) => { if (n.isText && !f) f = n.marks.find((m) => m.type.name === 'textStyle')?.attrs.font; }); return f; });
  eq(font, 'Arial', 'шрифт применён к выделенному тексту');
  // Недавние: выбранный шрифт первым.
  await p.click('select[data-command="format.fontName"]');
  await p.waitForSelector('.font-picker .fp-head');
  eq(await p.$eval('.font-picker .fp-head', (h) => h.textContent), 'Недавние', 'раздел «Недавние»');
  eq(await p.$eval('.font-picker .fp-row', (r) => r.dataset.font), 'Arial', 'последний выбранный — первым');
  await p.keyboard.press('Escape');
  ok(!(await p.$('.font-picker')), 'Esc закрывает окно');
  await p.context().close();
});

await test('чёткие значки ленты: большие — рисунок 32/28 px, средние и малые — 20 px, виден один рисунок', async () => {
  const p = await page();
  await p.click('#tabs .tab:has-text("Вставка")');
  const info = (sel) => p.$eval(sel, (b) => [...b.querySelectorAll('svg')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => [s.getAttribute('viewBox'), Math.round(s.getBoundingClientRect().width)]));
  eq(await info('.ribbon-menu-btn[title="Таблица"]'), [['0 0 32 32', 32]], 'Таблица: значок под 32 px');
  await p.click('#tabs .tab:has-text("Главная")');
  const small = await p.$$eval('#ribbon .btn.small, #ribbon .btn.medium', (bs) => bs.filter((b) => b.getBoundingClientRect().width > 0).map((b) => [...b.querySelectorAll('svg')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => [s.getAttribute('viewBox'), Math.round(s.getBoundingClientRect().width)])).filter((x) => x.length));
  ok(small.every((x) => x.length === 1), 'у каждой кнопки виден один рисунок');
  ok(small.every((x) => x[0][0] === `0 0 ${x[0][1]} ${x[0][1]}`), `рисунок не растянут: ${JSON.stringify(small.filter((x) => x[0][0] !== `0 0 ${x[0][1]} ${x[0][1]}`))}`);
  await p.context().close();
});

await test('регистр (Aa, Shift+F3) и межстрочный интервал кнопкой с меню', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('пРИВЕТ, КАК ДЕЛА? всё хорошо.');
  const text = () => p.evaluate(() => window.ens.view.state.doc.textContent);
  // Часть текста жирная: оформление при смене регистра сохраняется.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.addMark(1, 7, E.schema.marks.strong.create())); });
  await p.keyboard.press('Control+KeyA');
  const pick = async (label) => { await p.click('[data-command="format.caseMenu"]'); await p.click(`.case-menu button:has-text("${label}")`); return text(); };
  eq(await pick('иЗМЕНИТЬ'), 'Привет, как дела? ВСЁ ХОРОШО.', 'инверсия (случайный Caps Lock)');
  eq(await pick('Как в предложениях'), 'Привет, как дела? Всё хорошо.', 'как в предложениях');
  eq(await pick('ВСЕ ПРОПИСНЫЕ'), 'ПРИВЕТ, КАК ДЕЛА? ВСЁ ХОРОШО.', 'все прописные');
  eq(await pick('все строчные'), 'привет, как дела? всё хорошо.', 'все строчные');
  eq(await pick('Начинать С Прописных'), 'Привет, Как Дела? Всё Хорошо.', 'каждое слово с прописной');
  const bold = await p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.isText && n.marks.length) out.push(n.text); }); return out; });
  eq(bold, ['Привет'], 'жирный остался на том же слове');
  // Shift+F3 по кругу: смешанный → ПРОПИСНЫЕ → строчные → Как в предложениях.
  await p.keyboard.press('Shift+F3'); eq(await text(), 'ПРИВЕТ, КАК ДЕЛА? ВСЁ ХОРОШО.', 'Shift+F3: прописные');
  await p.keyboard.press('Shift+F3'); eq(await text(), 'привет, как дела? всё хорошо.', 'Shift+F3: строчные');
  await p.keyboard.press('Shift+F3'); eq(await text(), 'Привет, как дела? Всё хорошо.', 'Shift+F3: как в предложениях');
  await p.keyboard.press('Control+KeyZ');
  eq(await text(), 'привет, как дела? всё хорошо.', 'отмена — на шаг');
  // Без выделения — слово под курсором.
  await p.evaluate(() => { const E = window.ens; const at = E.view.state.doc.content.size - 4; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, at))); });
  await p.keyboard.press('Shift+F3');
  eq(await text(), 'привет, как дела? всё Хорошо.', 'слово под курсором (строчное → с прописной)');
  await p.keyboard.press('Shift+F3');
  eq(await text(), 'привет, как дела? всё ХОРОШО.', 'и дальше по кругу — прописные');
  // Межстрочный интервал: значок с меню вместо широкого списка.
  ok(!(await p.$('select[data-command="para.line"]')), 'широкого списка больше нет');
  await p.click('[data-command="para.lineMenu"]');
  eq(await p.$eval('.line-menu button[aria-checked="true"]', (b) => b.textContent), '✓1,0', 'отмечен текущий 1,0');
  await p.click('.line-menu button:has-text("1,5")');
  eq(await p.evaluate(() => window.ens.view.state.doc.firstChild.attrs.line), 1.5, 'интервал 1,5');
  await p.click('[data-command="para.lineMenu"]');
  await p.click('.line-menu button:has-text("Добавить интервал перед абзацем")');
  eq(await p.evaluate(() => window.ens.view.state.doc.firstChild.attrs.before), 12, 'интервал перед абзацем');
  await p.context().close();
});

await test('линейки тоньше и точнее: 22 px, деления на целых пикселях, миллиметры видны', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.waitForTimeout(300);
  const r = await p.evaluate(() => {
    const h = document.getElementById('hruler').getBoundingClientRect().height;
    const lines = [...document.querySelectorAll('#hr-inner svg line')];
    const xs = lines.map((l) => Number(l.getAttribute('x1')));
    return { h: Math.round(h), n: lines.length, crisp: xs.every((x) => Math.abs((x % 1) - 0.5) < 1e-6), mm: lines.filter((l) => Number(l.getAttribute('y2')) - Number(l.getAttribute('y1')) === 2).length };
  });
  eq(r.h, 22, 'толщина горизонтальной линейки');
  ok(r.crisp, 'все деления на x+0,5 — линии в 1 px чёткие');
  ok(r.mm > 100, `миллиметровые деления: ${r.mm}`);
  await p.context().close();
});
await test('правки: значок ¶ на ленте виден; ссылка через окно не съедает текст; подсказка и «рука» по Ctrl', async () => {
  const p = await page();
  ok(await p.$eval('[data-command="view.marks"]', (b) => !!b.querySelector('svg')), 'у кнопки «Отобразить все знаки» есть значок');
  await p.click('.ProseMirror');
  await p.keyboard.type('Сайт компании здесь');
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 6, 14))); });
  await p.keyboard.press('Control+KeyK');
  await p.waitForSelector('#dialog:not([hidden]) input');
  await p.fill('#dialog input', 'https://example.org');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#dialog', { state: 'hidden' });
  eq(await p.evaluate(() => window.ens.view.state.doc.textContent), 'Сайт компании здесь', 'текст на месте, Enter не дошёл до документа');
  eq(await p.evaluate(() => window.ens.view.state.doc.childCount), 1, 'абзац не разорван');
  const a = await p.$('.ProseMirror a');
  ok(/Ctrl\+щелчок/.test(await a.getAttribute('title')), 'подсказка «Ctrl+щелчок — открыть ссылку»');
  await p.keyboard.down('Control');
  await p.mouse.move(10, 10);
  eq(await a.evaluate((x) => getComputedStyle(x).cursor), 'pointer', 'с Ctrl над ссылкой — «рука»');
  await p.keyboard.up('Control');
  await p.mouse.move(12, 12);
  eq(await a.evaluate((x) => getComputedStyle(x).cursor), 'text', 'без Ctrl — обычный курсор');
  await p.context().close();
});
await test('правки линейки: граница поля берётся по всей высоте, отступы уходят в поле до края листа, подсказки', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Абзац для отступа');
  await p.waitForSelector('#hr-inner .ri-left:not([hidden])');
  // Граница левого поля: хватаем ниже метки первой строки и выше выступа — раньше там было «мимо».
  const m = await (await p.$('#hr-inner .rm[aria-label="Левое поле"]')).boundingBox();
  ok(m.height >= 20, `граница поля по всей высоте линейки: ${m.height}`);
  const left0 = await p.evaluate(() => window.ens.getMeta().page.left);
  await p.mouse.move(m.x + m.width / 2, m.y + 9);
  await p.mouse.down();
  await p.mouse.move(m.x + m.width / 2 + 30, m.y + 9, { steps: 4 });
  await p.mouse.up();
  ok((await p.evaluate(() => window.ens.getMeta().page.left)) - left0 > 15, 'левое поле сдвинулось');
  // Отступ слева уводим в серую часть (в поле).
  const li = await (await p.$('#hr-inner .ri-left')).boundingBox();
  await p.mouse.move(li.x + li.width / 2, li.y + li.height / 2);
  await p.mouse.down();
  await p.mouse.move(li.x + li.width / 2 - 40, li.y + li.height / 2, { steps: 4 });
  await p.mouse.up();
  const ind = await p.evaluate(() => window.ens.view.state.doc.firstChild.attrs.indent);
  ok(ind < -20, `отступ слева отрицательный (в поле): ${ind}`);
  // Не дальше края листа.
  const li2 = await (await p.$('#hr-inner .ri-left')).boundingBox();
  await p.mouse.move(li2.x + li2.width / 2, li2.y + li2.height / 2);
  await p.mouse.down();
  await p.mouse.move(li2.x - 600, li2.y + li2.height / 2, { steps: 4 });
  await p.mouse.up();
  const r = await p.evaluate(() => ({ ind: window.ens.view.state.doc.firstChild.attrs.indent, left: window.ens.getMeta().page.left }));
  ok(Math.abs(r.ind + r.left) < 1, `отступ упёрся в край листа: ${r.ind} при поле ${r.left}`);
  const hint = await p.$eval('#hr-inner .rm[aria-label="Левое поле"]', (e) => e.title);
  ok(/тяните/.test(hint), `подсказка у границы поля: ${hint}`);
  ok(/поле/.test(await p.$eval('#hr-inner .ri-left', (e) => e.title)), 'подсказка у маркера отступа');
  await p.context().close();
});
await test('таблица из файла Excel (.xlsx): формулы из файла, общие формулы, неподдержанное — значением; Ctrl+V значений — итоги формулами', async () => {
  const { zipSync, strToU8 } = createRequire(import.meta.url)('fflate');
  // Книга как у пользователя: A1:E3, E1 = C1+B1+A1, E2 = C2+B2-A2, строка 3 — СУММ (общая формула), D — пусто.
  // На втором листе — функция, которой в тексте нет (ВПР): остаётся значением.
  const sheet1 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><v>3</v></c><c r="D1" s="2"/><c r="E1"><f>C1+B1+A1</f><v>6</v></c></row>
    <row r="2"><c r="A2"><v>7</v></c><c r="B2"><v>9</v></c><c r="C2"><v>11</v></c><c r="E2"><f>C2+B2-A2</f><v>13</v></c></row>
    <row r="3"><c r="A3"><f t="shared" ref="A3:C3" si="0">SUM(A1:A2)</f><v>8</v></c><c r="B3"><f t="shared" si="0"/><v>11</v></c><c r="C3"><f t="shared" si="0"/><v>14</v></c><c r="E3"><f>SUM(E1:E2)</f><v>19</v></c></row>
  </sheetData></worksheet>`;
  const sheet2 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2"><v>5</v></c></row>
    <row r="3"><c r="B3" t="inlineStr"><is><t>Код</t></is></c><c r="C3"><f>VLOOKUP(1,Лист1!A1:B2,2)</f><v>2</v></c></row>
  </sheetData></worksheet>`;
  const xlsx = zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Лист1" sheetId="1" r:id="rId1"/><sheet name="Цены" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>Цена &amp; НДС</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8(sheet1), 'xl/worksheets/sheet2.xml': strToU8(sheet2),
  });
  const p = await page();
  await p.click('.ProseMirror');
  await p.click('#tabs .tab:has-text("Вставка")');
  await p.click('.ribbon-menu-btn[title="Таблица"]');
  ok(await p.$('.ribbon-menu-item[data-command="insert.excel"]'), 'пункт «Из Excel» в меню «Таблица» на ленте «Вставка»');
  await p.keyboard.press('Escape');
  await p.setInputFiles('#xlsx-input', { name: 'книга.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(xlsx) });
  await p.waitForSelector('.sheet-pick');
  eq(await p.$$eval('.sheet-pick', (b) => b.map((x) => x.textContent)), ['Лист1 — 3×5', 'Цены — 2×2'], 'выбор листа');
  await p.click('.sheet-pick');
  const formulas = () => p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.attrs.formula) out.push(n.attrs.formula); }); return out; });
  const grid = () => p.evaluate(() => [...window.ens.view.dom.querySelectorAll('table')].map((t) => [...t.querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent))));
  eq(await formulas(), ['=C1+B1+A1', '=C2+B2-A2', '=SUM(A1:A2)', '=SUM(B1:B2)', '=SUM(C1:C2)', '=SUM(E1:E2)'], 'все формулы, общие — развёрнуты');
  eq((await grid())[0], [['1', '2', '3', '', '6'], ['7', '9', '11', '', '13'], ['8', '11', '14', '', '19']], 'значения');
  // Правка числа: A1 1 → 4 — пересчитываются E1, A3 и E3 (E2 от A1 не зависит).
  await p.waitForTimeout(700);
  await p.evaluate(() => { const E = window.ens; let pos = null; E.view.state.doc.descendants((n, q) => { if (pos == null && n.isText && n.text === '1') pos = q; }); E.view.dispatch(E.view.state.tr.insertText('4', pos, pos + 1)); });
  const g = (await grid())[0];
  eq([g[0][4], g[1][4], g[2][0], g[2][4]], ['9', '13', '11', '22'], 'пересчёт как в Excel');
  // Второй лист: строка из общих строк, ВПР со ссылкой на другой лист — значением.
  await p.keyboard.press('Control+End');
  await p.setInputFiles('#xlsx-input', { name: 'книга.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(xlsx) });
  await p.waitForSelector('.sheet-pick');
  await p.click('.sheet-pick >> nth=1');
  eq((await grid())[1], [['Цена & НДС', '5'], ['Код', '2']], 'второй лист значениями');
  ok(/Значениями оставлены 1/.test(await p.$eval('#toast', (t) => t.textContent)), 'сообщение: одна формула оставлена значением');
  await p.context().close();

  // Ctrl+V из Excel: в буфере только значения (HTML без x:fmla) — итоги становятся формулами.
  const q = await page();
  await q.click('.ProseMirror');
  const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table>
    <tr><td x:num>1</td><td x:num>2</td><td x:num>3</td><td></td><td x:num>6</td></tr>
    <tr><td x:num>7</td><td x:num>9</td><td x:num>11</td><td></td><td x:num>13</td></tr>
    <tr><td x:num>8</td><td x:num>11</td><td x:num>14</td><td></td><td x:num>19</td></tr></table></body></html>`;
  await q.evaluate((h) => { const dt = new DataTransfer(); dt.setData('text/html', h); dt.setData('text/plain', '1\t2'); window.ens.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, html);
  const f2 = await q.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.attrs.formula) out.push(n.attrs.formula); }); return out; });
  eq(f2, ['=SUM(LEFT)', '=SUM(ABOVE)', '=SUM(ABOVE)', '=SUM(ABOVE)', '=SUM(ABOVE)'], 'итоги строки и столбца распознаны (E2 = C2+B2−A2 — не сумма, осталась числом)');
  await q.context().close();
});

await test('вставка из Excel: таблица с живыми формулами (смещение адресов подбирается), пересчёт, DOCX, специальная вставка', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  // Кусок листа Excel B2:D5 — формулы с адресами листа (как кладёт Excel), рядом показанные значения.
  const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table>
    <tr><td>Товар</td><td>Кол-во</td><td>Сумма</td></tr>
    <tr><td>Бумага</td><td x:num="3">3</td><td x:num="1500" x:fmla="=C3*500">1 500</td></tr>
    <tr><td>Ручки</td><td x:num="10">10</td><td x:num="250" x:fmla="=C4*25">250</td></tr>
    <tr><td>Итого</td><td x:num="13" x:fmla="=SUM(C3:C4)">13</td><td x:num="1750" x:fmla="=SUM(D3:D4)">1 750</td></tr>
  </table></body></html>`;
  const paste = (h, t) => p.evaluate(({ h, t }) => {
    const dt = new DataTransfer();
    if (h) dt.setData('text/html', h);
    dt.setData('text/plain', t);
    window.ens.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { h, t });
  await paste(html, 'Товар\tКол-во\tСумма');
  const grid = () => p.evaluate(() => { const t = window.ens.view.dom.querySelector('table'); return [...t.querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent)); });
  const formulas = () => p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.attrs.formula) out.push(n.attrs.formula); }); return out; });
  eq(await formulas(), ['=B2*500', '=B3*25', '=SUM(B2:B3)', '=SUM(C2:C3)'], 'адреса листа пересчитаны на адреса таблицы');
  eq((await grid())[3], ['Итого', '13', '1 750'], 'итоги на месте');
  // Меняем количество бумаги 3 → 5: сумма и итоги пересчитываются, одна отмена возвращает всё.
  await p.waitForTimeout(700); // отдельный шаг истории (правки ближе 0,6 с объединяются)
  await p.evaluate(() => {
    const E = window.ens; let pos = null;
    E.view.state.doc.descendants((n, q) => { if (pos == null && n.isText && n.text === '3') pos = q; });
    E.view.dispatch(E.view.state.tr.insertText('5', pos, pos + 1));
  });
  const g2 = await grid();
  eq([g2[1][2], g2[3][1], g2[3][2]], ['2 500', '15', '2 750'], 'пересчёт после правки числа');
  await p.keyboard.press('Control+KeyZ');
  eq((await grid())[3][2], '1 750', 'одна отмена — и число, и итоги назад');
  // DOCX: формулы пишутся полем { =… } с результатом и читаются обратно.
  const back = await p.evaluate(() => {
    const E = window.ens;
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'f');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const b = E.importDocx(bytes);
    const f = []; b.doc.descendants((n) => { if (n.attrs.formula) f.push(n.attrs.formula); });
    return { fld: (xml.match(/w:instr=" =/g) ?? []).length, f, lossy: b.meta.lossy };
  });
  eq(back.fld, 4, 'в DOCX четыре поля-формулы');
  eq(back.f, ['=B2*500', '=B3*25', '=SUM(B2:B3)', '=SUM(C2:C3)'], 'формулы прочитаны из DOCX');
  ok(!back.lossy.some((x) => /пол/.test(x)), `без предупреждения о потерях: ${back.lossy}`);
  // Формула из окна, как в Word: =SUM(ABOVE) в новой строке.
  await p.evaluate(() => { const E = window.ens; E.loadDoc(E.schema.nodes.doc.create(null, [E.schema.nodes.paragraph.create()]), E.getMeta(), 'n'); });
  await p.click('.ProseMirror');
  await paste('', '10\t20\n30\t40\n\t');
  ok(!(await p.$('.ProseMirror table')), 'обычная вставка текста с табуляцией — текстом, как в Word');
  // Специальная вставка: буфер прочитать нельзя → ждём Ctrl+V и вставляем таблицей.
  await p.evaluate(() => { const E = window.ens; E.loadDoc(E.schema.nodes.doc.create(null, [E.schema.nodes.paragraph.create()]), E.getMeta(), 'n'); });
  await p.click('.ProseMirror');
  await p.keyboard.press('Control+Alt+KeyV');
  await p.waitForSelector('#dialog:not([hidden]) .paste-opts');
  await p.check('#dialog input[value="table"]');
  await p.click('#dialog button.primary');
  await p.waitForFunction(() => document.body.innerText.includes('Нажмите Ctrl+V'));
  await paste('', '10\t20\n30\t40\n\t');
  await p.waitForSelector('.ProseMirror table');
  // Ставим формулу в последнюю ячейку первого столбца.
  await p.evaluate(() => { const E = window.ens; let pos = null; E.view.state.doc.descendants((n, q) => { if (n.type.name === 'table_cell') pos = q; }); });
  await p.evaluate(() => { const E = window.ens; const cells = []; E.view.state.doc.descendants((n, q) => { if (n.type.name === 'table_cell') cells.push(q); }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, cells[4] + 2))); });
  await p.evaluate(() => window.ens.run('table.formula'));
  await p.waitForSelector('#dialog:not([hidden]) input');
  eq(await p.$eval('#dialog input', (i) => i.value), '=SUM(ABOVE)', 'по умолчанию — сумма выше, как в Word');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#dialog', { state: 'hidden' });
  eq((await grid())[2][0], '40', '=SUM(ABOVE) = 10 + 30');
  await p.context().close();
});

await test('формулы таблиц: функции по-русски и по-английски, проценты, ABOVE/LEFT, ошибки и цикл', async () => {
  const p = await page();
  const r = await p.evaluate(async () => {
    const { computeGrid, parseNum } = await import('/src/table-formulas.ts');
    const text = [['10', '20', ''], ['3 000,5', '15 %', ''], ['', '', '']];
    const f = (r, c, x) => { const g = text.map((row) => row.map(() => null)); g[r][c] = x; return computeGrid(text, g).get(`${r},${c}`); };
    return {
      sum: f(2, 0, '=SUM(ABOVE)'), summ: f(2, 0, '=СУММ(A1:A2)'), avg: f(0, 2, '=СРЗНАЧ(LEFT)'), pct: f(2, 1, '=B2*200'),
      round: f(2, 2, '=ОКРУГЛ(A2/7; 1)'), pow: f(2, 2, '=2^10'), div0: f(2, 2, '=A1/(B1-20)'), bad: f(2, 2, '=A1+'), name: f(2, 2, '=НЕТТАКОЙ(1)'),
      ref: f(2, 2, '=Z99'), num: [parseNum('3 658 420'), parseNum('1 234,5'), parseNum('−7'), parseNum('12,5 %'), parseNum('абв')],
      cycle: computeGrid([['', '']], [['=B1', '=A1']]).get('0,0'),
    };
  });
  eq([r.sum, r.summ, r.avg, r.pct, r.round, r.pow], ['3 010,5', '3 010,5', '15', '30', '428,6', '1 024'], 'результаты');
  eq([r.div0, r.bad, r.name, r.ref, r.cycle], ['#ДЕЛ/0!', '#ОШИБКА!', '#ИМЯ?', '#ССЫЛКА!', '#ЦИКЛ!'], 'ошибки');
  eq(r.num.slice(0, 4), [3658420, 1234.5, -7, 0.125], 'числа по-русски');
  ok(Number.isNaN(r.num[4]), 'текст — не число');
  await p.context().close();
});
await test('пункт 10: перенос слов, подложка на каждой странице, колонки сохраняются в DOCX без потерь', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const long = 'Электрификация достопримечательностей одновременно с переоборудованием предприятий. '.repeat(30);
    E.loadDoc(s.nodes.doc.create(null, Array.from({ length: 6 }, () => s.nodes.paragraph.create({ align: 'justify' }, s.text(long)))), E.getMeta(), 'p10');
  });
  await p.waitForTimeout(400);
  // Перенос слов.
  const lines = () => p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(window.ens.view.dom.querySelector('p')); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; });
  const before = await lines();
  await p.evaluate(() => window.ens.run('layout.hyphenation'));
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => window.ens.view.dom.classList.contains('hyphenate')), 'перенос включён');
  await p.click('#tabs .tab:text-is("Макет")');
  ok(await p.$eval('[data-command="layout.hyphenation"]', (b) => b.classList.contains('on')), 'кнопка на ленте нажата');
  const after = await lines();
  ok(after <= before, `строк не больше: ${before} → ${after}`);
  ok(await p.evaluate(() => window.ens.isDirty()), 'документ помечен изменённым');
  // Подложка из окна: готовая надпись.
  await p.evaluate(() => window.ens.run('layout.watermark'));
  await p.waitForSelector('#dialog:not([hidden]) .wm-preset');
  await p.click('#dialog .wm-preset:has-text("ЧЕРНОВИК")');
  await p.waitForTimeout(300);
  const wm = await p.evaluate(() => ({ papers: document.querySelectorAll('.paper').length, marks: [...document.querySelectorAll('.paper .watermark')].map((w) => w.textContent), angle: getComputedStyle(document.querySelector('.paper .watermark')).transform }));
  ok(wm.papers >= 2 && wm.marks.length === wm.papers && wm.marks.every((t) => t === 'ЧЕРНОВИК'), `подложка на каждом листе: ${JSON.stringify(wm)}`);
  ok(wm.angle !== 'none', 'надпись повёрнута');
  // DOCX: подложка как у Word, перенос — w:autoHyphenation; колонки (2) раздела сохраняются.
  const r = await p.evaluate(() => {
    const E = window.ens;
    const m = { ...E.getMeta(), page: { ...E.getMeta().page, cols: 2, colSpace: 35.4 } };
    const bytes = E.exportDocx(E.view.state.doc, m, 'p10');
    const files = E.unzip(bytes);
    const txt = (n) => (files[n] ? new TextDecoder().decode(files[n]) : '');
    const back = E.importDocx(bytes);
    return {
      hdr: txt('word/header1.xml'), settings: txt('word/settings.xml'), doc: txt('word/document.xml'),
      wm: back.meta.watermark, hy: back.meta.hyphenate, cols: back.meta.page.cols, header: back.meta.hf.header, lossy: back.meta.lossy,
      again: (() => { const b2 = E.exportDocx(back.doc, back.meta, 'x'); return new TextDecoder().decode(E.unzip(b2)['word/document.xml']).includes('w:cols w:num="2"'); })(),
    };
  });
  ok(r.hdr.includes('PowerPlusWaterMarkObject') && r.hdr.includes('string="ЧЕРНОВИК"'), 'подложка в колонтитуле, как у Word');
  ok(r.settings.includes('<w:autoHyphenation/>'), 'перенос слов в настройках документа');
  ok(r.doc.includes('<w:cols w:num="2"'), 'колонки в свойствах раздела');
  eq([r.wm, r.hy, r.cols], ['ЧЕРНОВИК', true, 2], 'всё прочитано обратно');
  eq(r.header, null, 'колонтитул, созданный только ради подложки, пустой');
  eq(r.lossy, [], 'без потерь');
  ok(r.again, 'колонки переживают второе сохранение');
  // Убрать подложку.
  await p.evaluate(() => window.ens.run('layout.watermark'));
  await p.waitForSelector('#dialog:not([hidden]) .wm-preset');
  await p.click('#dialog button:has-text("Убрать подложку")');
  await p.waitForTimeout(200);
  eq(await p.$$eval('.paper .watermark', (w) => w.length), 0, 'подложка убрана');
  await p.context().close();
});
await test('новый документ не считается изменённым (нет вопроса «Сохранить изменения?»)', async () => {
  const p = await page();
  eq(await p.evaluate(() => window.ens.isDirty()), false, 'чистый документ при запуске');
  await p.context().close();
});

// --- Символ и формула
await test('символ: поиск по-русски, вставка у курсора, недавние', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Цена 100 ');
  await p.evaluate(() => window.ens.run('insert.symbol'));
  await p.waitForSelector('.symbols-dialog');
  await p.fill('.symbols-dialog input[type=search]', 'рубль');
  eq(await p.$$eval('.symbols-dialog .sym-grid .sym', (b) => b.map((x) => x.textContent)), ['₽'], 'найден рубль');
  await p.click('.symbols-dialog .sym-grid .sym');
  await p.fill('.symbols-dialog input[type=search]', 'градус');
  ok((await p.$$eval('.symbols-dialog .sym-grid .sym', (b) => b.map((x) => x.textContent))).includes('°'), 'градус');
  eq(await p.$$eval('.symbols-dialog .sym-recent .sym', (b) => b.map((x) => x.textContent)), ['₽'], 'недавние');
  await p.click('.symbols-dialog button.primary');
  eq(await text(p), 'Цена 100 ₽', 'знак вставлен у курсора');
  await p.context().close();
});
await test('формула: Alt+= — запись в стиле LaTeX, живой просмотр, MathML на листе, правка двойным щелчком', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Корни: ');
  await p.keyboard.press('Alt+Equal');
  await p.waitForSelector('.math-dialog textarea');
  await p.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await p.keyboard.type('x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}');
  ok(await p.$('.math-dialog .math-preview math mfrac msqrt msup'), 'просмотр: дробь, корень, степень');
  await p.keyboard.press('Control+Enter');
  await p.waitForSelector('.ProseMirror span.math math');
  ok(await p.$('.ProseMirror span.math math mfrac'), 'формула на листе');
  eq(await p.evaluate(() => { let t; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'math') t = n.attrs.tex; }); return t; }), 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', 'запись хранится');
  await p.dblclick('.ProseMirror span.math');
  await p.waitForSelector('.math-dialog textarea');
  await p.fill('.math-dialog textarea', '\\alpha^2 + \\beta_1');
  await p.click('.math-dialog button.primary');
  ok(await p.$('.ProseMirror span.math math msub'), 'формула изменена');
  eq(await p.$$eval('.ProseMirror span.math', (e) => e.length), 1, 'одна формула, не две');
  await p.context().close();
});
await test('формулы в docx: OMML (дробь, корень, степени, индексы, сумма, скобки) туда и обратно, формулы Word читаются', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const texs = ['x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', '\\sum_{i=1}^{n} x_i', 'S = \\pi r^2', '\\sqrt[3]{(a + b)}', 'a \\le b \\cdot c'];
    const doc = s.nodes.doc.create(null, texs.map((t) => s.nodes.paragraph.create(null, [s.text('Ф: '), s.nodes.math.create({ tex: t })])));
    const bytes = E.exportDocx(doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    const render = (d) => { E.loadDoc(d, E.getMeta(), 'm'); return [...document.querySelectorAll('.ProseMirror span.math')].map((e) => e.innerHTML); };
    const a = render(doc), b = render(back.doc);
    return { xml, a, b, lossy: back.meta.lossy, texBack: (() => { const out = []; back.doc.descendants((n) => { if (n.type.name === 'math') out.push(n.attrs.tex); }); return out; })() };
  });
  ok(r.xml.includes('<m:oMath><m:r>') && r.xml.includes('<m:f><m:num>') && r.xml.includes('<m:rad>') && r.xml.includes('<m:nary><m:naryPr><m:chr m:val="∑"/>'), 'OMML: дробь, корень, сумма');
  ok(r.xml.includes('xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'), 'пространство имён m');
  eq(r.lossy, [], 'без потерь (раньше — «формулы»)');
  eq(r.b, r.a, `формулы те же после круга: ${JSON.stringify(r.texBack)}`);
  await p.context().close();
});
// --- Конструктор и макет таблиц
const TBL_SETUP = () => {
  const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, t ? s.text(t) : null);
  const cell = (t) => s.nodes.table_cell.create({ colwidth: [150] }, P(t));
  const row = (...t) => s.nodes.table_row.create(null, t.map(cell));
  E.loadDoc(s.nodes.doc.create(null, [P('Перед'), s.nodes.table.create({ borders: true }, [row('Город', 'Жители'), row('Тула', '466'), row('Азов', '79'), row('Омск', '1110'), row('Итого', '1655')]), P('После')]), E.getMeta(), 't');
  E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 12)));
};
const cellInfo = (p) => p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') { out.push([n.textContent, n.attrs.background, n.firstChild.firstChild?.marks.some((m) => m.type.name === 'strong') ?? false]); } return n.type.name !== 'table_cell'; }); return out; });
await test('конструктор таблиц: стиль с параметрами (заголовок, итоги, чередование), заливка, повтор заголовка', async () => {
  const p = await page();
  await p.evaluate(TBL_SETUP);
  await p.evaluate(() => window.ens.run('table.style', 'blue'));
  let c = await cellInfo(p);
  eq(c[0], ['Город', '#2F5496', true], 'заголовок: заливка и полужирный');
  eq([c[2][1], c[4][1], c[6][1]], [null, '#D9E2F3', null], 'чередование строк');
  ok(await p.evaluate(() => { let h; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_row') { h ??= n.attrs.header; return false; } return true; }); return h; }), 'строка заголовка повторяется');
  await p.evaluate(() => window.ens.run('table.look.total'));
  c = await cellInfo(p);
  eq(c[8], ['Итого', '#B4C6E7', true], 'строка итогов');
  await p.evaluate(() => window.ens.run('table.look.header'));
  c = await cellInfo(p);
  eq(c[0][2], false, 'без заголовка полужирный снят');
  eq(await p.evaluate(() => { let l; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table') { l = n.attrs.look; return false; } return true; }); return l; }), { style: 'blue', header: false, total: true, banded: true, firstCol: false }, 'параметры стиля в таблице');
  // Заливка выделенной ячейки.
  await p.evaluate(() => window.ens.run('table.shade', '#FFFF00'));
  ok((await cellInfo(p)).some((x) => x[1] === '#FFFF00'), 'заливка ячейки');
  await p.keyboard.press('Control+KeyZ');
  ok(!(await cellInfo(p)).some((x) => x[1] === '#FFFF00'), 'отмена заливки');
  await p.context().close();
});
await test('макет таблицы: выделение, выравнивание в ячейке, направление текста, поля, сортировка, автоподбор, в текст', async () => {
  const p = await page();
  await p.evaluate(TBL_SETUP);
  await p.evaluate(() => window.ens.run('table.selRow'));
  eq(await p.evaluate(() => { const s = window.ens.view.state.selection; let n = 0; s.forEachCell?.(() => n++); return n; }), 2, 'строка выделена');
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 12))); });
  await p.evaluate(() => window.ens.run('table.selCol'));
  eq(await p.evaluate(() => { const s = window.ens.view.state.selection; let n = 0; s.forEachCell?.(() => n++); return n; }), 5, 'столбец выделен');
  await p.evaluate(() => window.ens.run('table.cellAlign', 'center-middle'));
  eq(await p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') out.push([n.attrs.valign, n.firstChild.attrs.align]); return n.type.name !== 'table_cell'; }); return out.filter((_, i) => i % 2 === 0); }),
    Array(5).fill(['middle', 'center']), 'по центру по обеим осям в столбце');
  await p.evaluate(() => window.ens.run('table.textDir'));
  ok(await p.$('.ProseMirror td.dir-btLr'), 'текст снизу вверх');
  // Сортировка по второму столбцу (числа), первая строка — заголовок.
  await p.evaluate(() => window.ens.run('table.sort'));
  await p.waitForSelector('#dialog:not([hidden]) select[aria-label="Столбец"]');
  await p.check('#dialog input[type=checkbox]');
  await p.selectOption('#dialog select[aria-label="Столбец"]', '1');
  await p.click('#dialog button.primary');
  eq((await cellInfo(p)).filter((_, i) => i % 2 === 0).map((x) => x[0]), ['Город', 'Азов', 'Тула', 'Омск', 'Итого'], 'числа по возрастанию, заголовок на месте');
  // Автоподбор по содержимому: ширины столбцов сняты.
  await p.evaluate(() => window.ens.run('table.autofit', 'content'));
  eq(await p.evaluate(() => { let w = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') w.push(n.attrs.colwidth); return n.type.name !== 'table_cell'; }); return [...new Set(w.map(String))]; }), ['null'], 'ширины сняты');
  ok(await p.$('.ProseMirror table.autofit'), 'таблица по содержимому');
  // Поля ячеек.
  await p.evaluate(() => window.ens.run('table.margins'));
  await p.waitForSelector('#dialog input[aria-label="Левое"]');
  await p.fill('#dialog input[aria-label="Левое"]', '0.5');
  await p.click('#dialog button.primary');
  eq(await p.evaluate(() => { let v; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table') { v = n.attrs.pad; return false; } return true; }); return v[3]; }), 14.2, 'левое поле 0,5 см');
  // В текст.
  await p.evaluate(() => window.ens.run('table.toText'));
  await p.waitForSelector('#dialog select[aria-label="Разделитель"]');
  await p.selectOption('#dialog select[aria-label="Разделитель"]', '; ');
  await p.click('#dialog button.primary');
  eq(await text(p), 'Перед|Город; Жители|Азов; 79|Тула; 466|Омск; 1110|Итого; 1655|После', 'таблица стала текстом');
  await p.context().close();
});
await test('таблица: перо рисует границу, ластик стирает (с соседней ячейкой), Esc выключает', async () => {
  const p = await page();
  await p.evaluate(TBL_SETUP);
  await p.evaluate(() => window.ens.run('table.penStyle', 'solid:1.5'));
  await p.evaluate(() => window.ens.run('table.penColor', '#C00000'));
  await p.evaluate(() => window.ens.run('table.penDraw'));
  ok(await p.$('.ProseMirror.pen-draw'), 'режим пера');
  const box = await p.$eval('.ProseMirror td >> nth=2', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.bottom - 2 }; });
  await p.mouse.click(box.x, box.y);
  const b = await p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') out.push(n.attrs.borders); return n.type.name !== 'table_cell'; }); return out; });
  eq(b[2].b, { w: 1.5, s: 'solid', c: '#C00000' }, 'нижняя граница ячейки');
  eq(b[4].t, { w: 1.5, s: 'solid', c: '#C00000' }, 'верхняя граница соседа снизу');
  await p.evaluate(() => window.ens.run('table.penErase'));
  await p.mouse.click(box.x, box.y);
  const e = await p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') out.push(n.attrs.borders); return n.type.name !== 'table_cell'; }); return out; });
  eq([e[2].b.s, e[4].t.s], ['none', 'none'], 'ластик стёр общую границу');
  await p.keyboard.press('Escape');
  ok(!(await p.$('.ProseMirror.pen-erase')), 'Esc выключил ластик');
  await p.context().close();
});
await test('таблицы в docx: стиль и параметры, поля ячеек, повтор заголовка, направление текста, автоподбор — туда и обратно', async () => {
  const p = await page();
  await p.evaluate(TBL_SETUP);
  await p.evaluate(() => window.ens.run('table.style', 'green'));
  await p.evaluate(() => window.ens.run('table.textDir'));
  await p.evaluate(() => window.ens.run('table.autofit', 'content'));
  await p.evaluate(() => { const E = window.ens; let pos = 0, node; E.view.state.doc.descendants((n, ps) => { if (n.type.name === 'table') { pos = ps; node = n; return false; } return true; }); E.view.dispatch(E.view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, pad: [2, 5.4, 2, 5.4] })); });
  const r = await p.evaluate(() => {
    const E = window.ens, doc = E.view.state.doc;
    const bytes = E.exportDocx(doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    let a, b; doc.descendants((n) => { if (n.type.name === 'table') { a = n; return false; } return true; }); back.doc.descendants((n) => { if (n.type.name === 'table') { b = n; return false; } return true; });
    return { xml, same: a.eq(b), a: JSON.stringify(a.toJSON()).slice(0, 600), b: JSON.stringify(b.toJSON()).slice(0, 600), lossy: back.meta.lossy };
  });
  ok(r.xml.includes('<w:tblStyle w:val="ENS-green"/>') && r.xml.includes('w:firstRow="1"'), 'стиль и w:tblLook');
  ok(r.xml.includes('<w:tblHeader/>') && r.xml.includes('<w:textDirection w:val="btLr"/>') && r.xml.includes('<w:tblCellMar>') && r.xml.includes('w:type="autofit"'), 'повтор заголовка, направление, поля, автоподбор');
  eq(r.lossy, [], 'без потерь');
  ok(r.same, `таблица та же после круга:\n${r.a}\n${r.b}`);
  await p.context().close();
});
// --- Список литературы (ГОСТ Р 7.0.100-2018)
const SRC = [
  { id: 1, kind: 'book', authors: ['Иванов И. И.', 'Петров П. П.'], title: 'Основы делопроизводства', info: 'учебник', edition: '2-е изд., перераб.', city: 'Москва', publisher: 'Юрайт', year: '2024', pages: '256 с.', isbn: '978-5-534-00000-1' },
  { id: 2, kind: 'article', authors: ['Сидорова А. В.'], title: 'Электронный документооборот в муниципалитетах', container: 'Делопроизводство', year: '2023', issue: '3', pages: '15–20' },
  { id: 3, kind: 'web', authors: [], title: 'Портал госуслуг', info: 'официальный сайт', url: 'https://www.gosuslugi.ru', accessed: '18.11.2026' },
  { id: 4, kind: 'book', authors: ['Андреев А. А.', 'Борисов Б. Б.', 'Васильев В. В.', 'Григорьев Г. Г.'], title: 'Архивное дело', city: 'Санкт-Петербург', publisher: 'Питер', year: '2022', pages: '320' },
];
await test('литература: записи по ГОСТ Р 7.0.100-2018, номера по первому упоминанию, [N, с. …], источник без ссылок отмечен', async () => {
  const p = await page();
  const r = await p.evaluate((src) => {
    const E = window.ens, s = E.schema, cite = (ids, page = '') => s.nodes.cite.create({ ids, page });
    const doc = s.nodes.doc.create({ sources: src }, [
      s.nodes.paragraph.create(null, [s.text('Как показано в работе '), cite([2], '17'), s.text(', а также '), cite([1, 3])]),
      s.nodes.paragraph.create(null, [s.text('Повторно '), cite([2])]),
      s.nodes.biblio.create(),
    ]);
    E.loadDoc(doc, E.getMeta(), 'lit');
    return { list: E.biblio(), cites: [...document.querySelectorAll('.ProseMirror span.cite')].map((e) => e.dataset.label), rows: [...document.querySelectorAll('.ProseMirror .biblio-row')].map((e) => [e.textContent, e.classList.contains('uncited')]) };
  }, SRC);
  eq(r.cites, ['[1, с. 17]', '[2; 3]', '[1]'], 'ссылки нумеруются по первому упоминанию');
  eq(r.rows.map((x) => x[0]), [
    '1. Сидорова, А. В. Электронный документооборот в муниципалитетах / А. В. Сидорова // Делопроизводство. – 2023. – № 3. – С. 15–20.',
    '2. Иванов, И. И. Основы делопроизводства : учебник / И. И. Иванов, П. П. Петров. – 2-е изд., перераб. – Москва : Юрайт, 2024. – 256 с. – ISBN 978-5-534-00000-1.',
    '3. Портал госуслуг : официальный сайт. – URL: https://www.gosuslugi.ru (дата обращения: 18.11.2026).',
    '4. Архивное дело / А. А. Андреев, Б. Б. Борисов, В. В. Васильев [и др.]. – Санкт-Петербург : Питер, 2022. – 320 с.',
  ], 'записи по ГОСТ');
  eq(r.rows.map((x) => x[1]), [false, false, false, true], 'источник без ссылок в тексте отмечен');
  await p.context().close();
});
await test('литература: окно «Источники» — карточка, ссылка с.страницей, список вставляется и обновляется сам, удаление источника → [?]', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Текст со ссылкой');
  await p.keyboard.press('Control+Alt+KeyL');
  await p.waitForSelector('.sources-dialog');
  await p.click('.sources-dialog .src-add');
  await p.fill('.sources-dialog textarea[aria-label="Авторы"]', 'Иванов И. И.');
  await p.fill('.sources-dialog input[aria-label="Заглавие"]', 'Кадры');
  await p.fill('.sources-dialog input[aria-label="Город"]', 'Москва');
  await p.fill('.sources-dialog input[aria-label="Издательство"]', 'Наука');
  await p.fill('.sources-dialog input[aria-label="Год"]', '2020');
  eq(await p.textContent('.sources-dialog .src-preview'), 'Иванов, И. И. Кадры / И. И. Иванов. – Москва : Наука, 2020.', 'предпросмотр записи');
  await p.fill('.sources-dialog input[aria-label="Страница"]', '25');
  await p.click('.sources-dialog button:has-text("Вставить ссылку")');
  await p.waitForSelector('.ProseMirror span.cite');
  eq(await p.$eval('.ProseMirror span.cite', (e) => e.dataset.label), '[1, с. 25]', 'ссылка в тексте');
  await p.evaluate(() => window.ens.run('biblio.insert'));
  await p.waitForSelector('.ProseMirror .biblio-row');
  eq(await p.$$eval('.ProseMirror .biblio-row', (r) => r.map((e) => e.textContent)), ['1. Иванов, И. И. Кадры / И. И. Иванов. – Москва : Наука, 2020.'], 'список вставлен');
  ok((await text(p)).includes('СПИСОК ИСПОЛЬЗОВАННЫХ ИСТОЧНИКОВ'), 'заголовок списка');
  // Правка карточки — список и ссылки обновляются сами.
  await p.keyboard.press('Control+Alt+KeyL');
  await p.waitForSelector('.sources-dialog');
  await p.fill('.sources-dialog input[aria-label="Год"]', '2021');
  await p.click('.sources-dialog button:has-text("Сохранить карточки")');
  await p.click('.sources-dialog button:has-text("Закрыть")');
  ok((await p.textContent('.ProseMirror .biblio-row')).includes('2021'), 'список обновился');
  // Удаление источника: ссылка становится «[?]», отмена возвращает.
  await p.keyboard.press('Control+Alt+KeyL');
  await p.waitForSelector('.sources-dialog');
  await p.click('.sources-dialog button:has-text("Удалить источник")');
  ok((await p.textContent('.sources-dialog .src-status')).includes('[?]'), 'предупреждение');
  await p.click('.sources-dialog button:has-text("Закрыть")');
  eq(await p.$eval('.ProseMirror span.cite', (e) => e.dataset.label), '[?]', 'ссылка без источника');
  await p.evaluate(() => window.ens.view.focus());
  await p.keyboard.press('Control+KeyZ');
  await p.keyboard.press('Control+KeyZ');
  eq(await p.$eval('.ProseMirror span.cite', (e) => e.dataset.label), '[1, с. 25]', 'отмена возвращает источник');
  await p.context().close();
});
await test('литература в docx: карточки, ссылки и список туда и обратно, в файле — готовый текст', async () => {
  const p = await page();
  const r = await p.evaluate((src) => {
    const E = window.ens, s = E.schema;
    const doc = s.nodes.doc.create({ sources: src }, [s.nodes.paragraph.create(null, [s.text('См. '), s.nodes.cite.create({ ids: [2], page: '17' })]), s.nodes.biblio.create()]);
    const bytes = E.exportDocx(doc, E.getMeta(), 'x');
    const f = E.unzip(bytes), dec = (n) => f[n] ? new TextDecoder().decode(f[n]) : '';
    const back = E.importDocx(bytes);
    return { xml: dec('word/document.xml'), item: dec('customXml/item2.xml'), same: back.doc.eq(doc), sources: back.doc.attrs.sources, lossy: back.meta.lossy };
  }, SRC);
  ok(r.xml.includes('<w:tag w:val="ens-cite:2|17"/>') && r.xml.includes('[1, с. 17]'), 'ссылка: тег и текст');
  ok(r.xml.includes('<w:tag w:val="ens-biblio"/>') && r.xml.includes('1. Сидорова, А. В.'), 'список: тег и строки');
  ok(r.item.includes('urn:ens-office:text:sources'), 'карточки в customXml');
  eq(r.sources, SRC, 'карточки после круга');
  eq(r.lossy, [], 'без потерь');
  ok(r.same, 'документ тот же');
  await p.context().close();
});
// --- Панель «Структура»
const OL_SETUP = () => {
  const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t)), H = (l, t) => s.nodes.heading.create({ level: l }, t ? s.text(t) : null);
  E.loadDoc(s.nodes.doc.create(null, [H(1, 'Введение'), P('текст введения'), H(1, 'Методы'), P('текст методов'), H(2, 'Опрос'), P('текст опроса'), H(1, 'Итоги'), H(3, 'Деталь'), P('х'), H(1, '')]), E.getMeta(), 'ol');
};
const olRows = (p) => p.$$eval('.outline-pane .ol-row', (r) => r.map((e) => [Number(e.dataset.level), e.querySelector('.ol-text').textContent, !!e.querySelector('.ol-warn')]));
const tops = (p) => p.evaluate(() => { const out = []; window.ens.view.state.doc.forEach((n) => out.push(n.textContent)); return out.join('|'); });
await test('структура: дерево заголовков, переход, замечания (пропуск уровня, пустой, без текста)', async () => {
  const p = await page();
  await p.evaluate(OL_SETUP);
  await p.keyboard.press('Control+Alt+KeyN');
  await p.waitForSelector('.outline-pane .ol-row');
  eq(await olRows(p), [[1, 'Введение', false], [1, 'Методы', false], [2, 'Опрос', false], [1, 'Итоги', false], [3, 'Деталь', true], [1, '(пустой заголовок)', true]], 'дерево и замечания');
  const titles = await p.$$eval('.outline-pane .ol-row', (r) => r.map((e) => e.title));
  ok(titles[4].includes('пропущен уровень') && titles[5].includes('пустой заголовок') && titles[5].includes('раздел без текста'), JSON.stringify(titles));
  ok((await p.textContent('.ol-summary')).includes('Замечаний'), 'сводка замечаний');
  await p.click('.outline-pane .ol-row >> nth=2');
  eq(await p.evaluate(() => window.ens.view.state.selection.$from.parent.textContent), 'Опрос', 'переход');
  ok(await p.$('.outline-pane .ol-row.current >> text=Опрос'), 'текущая глава подсвечена');
  // Правка заголовка видна в панели сразу.
  await p.keyboard.press('End');
  await p.keyboard.type(' граждан');
  await p.waitForFunction(() => [...document.querySelectorAll('.outline-pane .ol-text')].some((e) => e.textContent === 'Опрос граждан'));
  await p.context().close();
});
await test('структура: глава переносится целиком кнопками и перетаскиванием, отмена возвращает', async () => {
  const p = await page();
  await p.evaluate(OL_SETUP);
  await p.evaluate(() => window.ens.run('view.outline'));
  await p.waitForSelector('.outline-pane .ol-row');
  const start = await tops(p);
  // «Методы» (с подглавой «Опрос») — выше «Введения».
  await p.hover('.outline-pane .ol-row >> nth=1');
  await p.click('.outline-pane .ol-row >> nth=1 >> button:has-text("↑")');
  eq(await tops(p), 'Методы|текст методов|Опрос|текст опроса|Введение|текст введения|Итоги|Деталь|х|', 'глава с подглавой поднялась');
  // Перетаскиванием «Итоги» (с «Деталью») — перед «Введением».
  await p.dragAndDrop('.outline-pane .ol-row:has-text("Итоги")', '.outline-pane .ol-row:has-text("Введение")');
  eq(await tops(p), 'Методы|текст методов|Опрос|текст опроса|Итоги|Деталь|х|Введение|текст введения|', 'перетаскивание');
  // ↓ у «Методы»: встаёт после «Итогов».
  await p.hover('.outline-pane .ol-row >> nth=0');
  await p.click('.outline-pane .ol-row >> nth=0 >> button:has-text("↓")');
  eq(await tops(p), 'Итоги|Деталь|х|Методы|текст методов|Опрос|текст опроса|Введение|текст введения|', 'вниз');
  for (let i = 0; i < 3; i++) await p.keyboard.press('Control+KeyZ');
  eq(await tops(p), start, 'отмена возвращает исходный порядок');
  await p.context().close();
});
// --- Примечания
await test('примечания: создать (Ctrl+Alt+M), текст в панели, ответ, «решено», переход и удаление', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Срок исполнения десять дней');
  // Курсор в слове «десять» без выделения — примечание на слово.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 20))); });
  await p.keyboard.press('Control+Alt+KeyM');
  await p.waitForSelector('.comments-pane .cmt-card textarea');
  await p.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await p.keyboard.type('Уточнить срок');
  await p.keyboard.press('Control+Enter');
  let t = await p.evaluate(() => window.ens.listThreads());
  eq(t.map((x) => [x.quote, x.text, x.done]), [['десять', 'Уточнить срок', false]], 'примечание на слово');
  ok(t[0].author.length > 0, 'автор');
  ok(await p.$('.ProseMirror span.cmt'), 'текст подсвечен');
  // Ответ.
  await p.fill('.comments-pane .cmt-card textarea', 'Согласовано: 10 рабочих дней');
  await p.click('.comments-pane .cmt-card button:has-text("Ответить")');
  t = await p.evaluate(() => window.ens.listThreads());
  eq(t[0].replies.map((r) => r.text), ['Согласовано: 10 рабочих дней'], 'ответ');
  // Решено.
  await p.click('.comments-pane .cmt-card button:has-text("Решено")');
  eq((await p.evaluate(() => window.ens.listThreads()))[0].done, true, 'решено');
  ok(await p.$('.ProseMirror span.cmt.cmt-done'), 'решённое — серым');
  ok((await p.textContent('.cmt-pane-head')).includes('открытых 0'), 'счётчик открытых');
  // Второе примечание на выделение и переход между ними.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1, 5))); });
  await p.evaluate(() => window.ens.run('comment.new'));
  await p.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await p.keyboard.type('Второе');
  await p.keyboard.press('Control+Enter');
  eq((await p.evaluate(() => window.ens.listThreads())).map((x) => x.quote), ['Срок', 'десять'], 'по порядку в тексте');
  await p.evaluate(() => window.ens.run('comment.next'));
  eq(await p.evaluate(() => { const { from, to } = window.ens.view.state.selection; return window.ens.view.state.doc.textBetween(from, to); }), 'десять', 'переход к следующему');
  // Щелчок по карточке выделяет текст.
  await p.click('.comments-pane .cmt-card >> nth=0 >> .cmt-quote');
  eq(await p.evaluate(() => { const { from, to } = window.ens.view.state.selection; return window.ens.view.state.doc.textBetween(from, to); }), 'Срок', 'щелчок по карточке');
  // Удалить и отменить.
  await p.evaluate(() => window.ens.run('comment.delete'));
  eq((await p.evaluate(() => window.ens.listThreads())).length, 1, 'удалено');
  await p.keyboard.press('Control+KeyZ');
  eq((await p.evaluate(() => window.ens.listThreads())).length, 2, 'отмена возвращает');
  eq(await text(p), 'Срок исполнения десять дней', 'текст документа не изменился');
  await p.context().close();
});
await test('примечания в docx: comments.xml и commentsExtended.xml (ответы, «решено») туда и обратно', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const c1 = s.marks.comment.create({ id: 1, author: 'Иванов И.', date: '2026-11-18T09:00:00Z', text: 'Проверить\nдва абзаца', replies: [{ author: 'Петров П.', date: '2026-11-18T10:00:00Z', text: 'Проверил' }], done: true });
    const c2 = s.marks.comment.create({ id: 2, author: 'Сидорова', date: '2026-11-18T11:00:00Z', text: 'Через абзац', replies: [], done: false });
    const doc = s.nodes.doc.create(null, [
      s.nodes.paragraph.create(null, [s.text('Начало '), s.text('отмечено', [c1]), s.text(' и '), s.text('здесь', [c2])]),
      s.nodes.paragraph.create(null, [s.text('продолжение', [c2]), s.text(' конец')]),
    ]);
    const bytes = E.exportDocx(doc, E.getMeta(), 'x');
    const f = E.unzip(bytes), dec = (n) => f[n] ? new TextDecoder().decode(f[n]) : '';
    const back = E.importDocx(bytes);
    E.loadDoc(back.doc, back.meta, 'b');
    return { doc: dec('word/document.xml'), cm: dec('word/comments.xml'), ex: dec('word/commentsExtended.xml'), ct: dec('[Content_Types].xml'), rels: dec('word/_rels/document.xml.rels'),
      lossy: back.meta.lossy, threads: E.listThreads().map((t) => [t.author, t.text, t.replies.map((x) => x.author + ':' + x.text), t.done, t.quote]), text: back.doc.textBetween(0, back.doc.content.size, '|') };
  });
  ok(r.doc.includes('<w:commentRangeStart w:id="0"/><w:commentRangeStart w:id="1"/>'), 'диапазон ветки и ответа');
  ok(/<w:commentRangeEnd w:id="2"\/><w:r><w:commentReference w:id="2"\/><\/w:r>/.test(r.doc), 'конец диапазона во втором абзаце');
  ok(r.cm.includes('w:author="Иванов И."') && r.cm.includes('<w:annotationRef/>') && r.cm.includes('два абзаца'), 'comments.xml');
  ok(r.ex.includes('w15:paraIdParent=') && r.ex.includes('w15:done="1"'), 'commentsExtended.xml: ответ и «решено»');
  ok(r.ct.includes('/word/comments.xml') && r.rels.includes('comments.xml'), 'типы и связи');
  eq(r.lossy, [], 'без потерь');
  eq(r.threads, [['Иванов И.', 'Проверить\nдва абзаца', ['Петров П.:Проверил'], true, 'отмечено'], ['Сидорова', 'Через абзац', [], false, 'здесьпродолжение']], 'ветки после круга');
  eq(r.text, 'Начало отмечено и здесь|продолжение конец', 'текст');
  await p.context().close();
});
// --- Сноски
await test('сноски: Ctrl+Alt+F вставляет сноску с текстом, номера по порядку, подсказка при наведении, правка двойным щелчком', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Первое утверждение');
  await p.keyboard.press('Control+Alt+KeyF');
  await p.waitForSelector('.note-dialog .note-editor .ProseMirror');
  await p.keyboard.type('Источник первый');
  await p.keyboard.press('Control+Enter');
  await p.keyboard.type(' и второе');
  await p.keyboard.press('Control+Alt+KeyF');
  await p.waitForSelector('.note-dialog .note-editor .ProseMirror');
  await p.keyboard.type('Источник второй');
  await p.click('.note-dialog button:has-text("Готово")');
  const nums = () => p.$$eval('.ProseMirror sup.fn', (s) => s.map((e) => [e.dataset.n, e.dataset.tip]));
  eq(await nums(), [['1', 'Источник первый'], ['2', 'Источник второй']], 'номера и тексты');
  eq(await text(p), 'Первое утверждение и второе', 'основной текст без текста сносок');
  // Новая сноска в начале — номера сдвигаются.
  await p.keyboard.press('Home');
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 7))); });
  await p.keyboard.press('Control+Alt+KeyF');
  await p.waitForSelector('.note-dialog');
  await p.keyboard.type('Новая');
  await p.keyboard.press('Control+Enter');
  eq((await nums()).map((x) => x.join(':')), ['1:Новая', '2:Источник первый', '3:Источник второй'], 'перенумерация');
  // Подсказка при наведении.
  await p.hover('.ProseMirror sup.fn >> nth=1');
  const tip = await p.$eval('.ProseMirror sup.fn >> nth=1', (e) => getComputedStyle(e, '::before').content);
  ok(tip.includes('Источник первый'), `подсказка: ${tip}`);
  // Двойной щелчок — правка.
  await p.dblclick('.ProseMirror sup.fn >> nth=1');
  await p.waitForSelector('.note-dialog');
  await p.keyboard.type(', с. 25');
  await p.keyboard.press('Control+Enter');
  eq((await nums())[1][1], 'Источник первый, с. 25', 'текст изменён');
  // Концевая сноска — римские номера (курсор в конец абзаца).
  await p.evaluate(() => { const E = window.ens, d = E.view.state.doc; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.atEnd(d))); });
  await p.keyboard.press('Control+Alt+KeyD');
  await p.waitForSelector('.note-dialog');
  await p.keyboard.type('Концевая');
  await p.keyboard.press('Control+Enter');
  eq((await nums()).slice(-1)[0], ['i', 'Концевая'], 'концевая сноска');
  // Отмена убирает сноску вместе с текстом.
  const before = (await nums()).length;
  await p.keyboard.press('Control+KeyZ');
  await p.keyboard.press('Control+KeyZ');
  ok((await nums()).length < before, 'отмена');
  await p.context().close();
});
await test('сноски внизу страницы: место вычитается из страницы, текст сноски на своей странице, номер и текст', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const note = (t) => s.nodes.footnote.create({ content: [s.nodes.paragraph.create(null, [s.text(t, [s.marks.em.create()])]).toJSON()] });
    const long = 'Длинный абзац основного текста для проверки разрыва страницы со сносками внизу листа. '.repeat(6);
    const paras = [];
    for (let i = 0; i < 24; i++) paras.push(s.nodes.paragraph.create(null, [s.text(`${i + 1}. ${long}`), ...(i === 1 ? [note('Первая сноска: источник ' + 'очень длинный, '.repeat(12))] : []), ...(i === 2 ? [note('Вторая сноска')] : []), ...(i === 20 ? [note('Третья сноска на дальней странице')] : [])]));
    E.loadDoc(s.nodes.doc.create(null, paras), E.getMeta(), 'Сноски');
  });
  await p.waitForFunction(() => window.ens.pageBoxes().some((b) => b.notes?.length));
  await p.waitForTimeout(400);
  const r = await p.evaluate(() => {
    const E = window.ens, boxes = E.pageBoxes();
    const areas = [...document.querySelectorAll('#papers .paper')].map((paper, i) => ({ i, notes: [...paper.querySelectorAll('.fn-note')].map((n) => n.textContent.trim()), area: paper.querySelector('.fn-area')?.getBoundingClientRect() ?? null }));
    return { pages: boxes.length, labels: boxes.map((b) => (b.notes ?? []).flatMap((a) => a.list.map((x) => x.label))), areas, stuck: E.pagStats.stuck };
  });
  ok(r.pages >= 3, 'несколько страниц: ' + r.pages);
  eq(r.labels[0], ['1', '2'], 'сноски 1 и 2 на первой странице');
  ok(r.labels.slice(1).some((l) => l.includes('3')), 'третья сноска на своей странице: ' + JSON.stringify(r.labels));
  ok(r.areas[0].notes[0].startsWith('1') && r.areas[0].notes[0].includes('Первая сноска'), 'текст сноски с номером: ' + r.areas[0].notes[0]);
  ok(!r.stuck, 'вёрстка сошлась');
  // Последняя строка текста первой страницы — выше места сносок.
  const lastLine = await p.evaluate(() => {
    const E = window.ens, paper0 = document.querySelectorAll('#papers .paper')[0].getBoundingClientRect(), area = document.querySelector('#papers .paper .fn-area').getBoundingClientRect();
    const walker = document.createTreeWalker(E.view.dom, NodeFilter.SHOW_TEXT);
    let low = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const rc of rg.getClientRects()) if (rc.top < paper0.bottom && rc.bottom > paper0.top) low = Math.max(low, rc.bottom);
    }
    return { low, areaTop: area.top };
  });
  ok(lastLine.low <= lastLine.areaTop + 1, `текст не налезает на сноски: ${lastLine.low} ≤ ${lastLine.areaTop}`);
  // Без сносок места внизу не остаётся: удалили — область исчезла.
  await p.evaluate(() => { const E = window.ens; const tr = E.view.state.tr; const list = E.listNotes().reverse(); for (const n of list) tr.delete(n.pos, n.pos + 1); E.view.dispatch(tr); });
  await p.waitForFunction(() => !document.querySelector('#papers .fn-area'));
  await p.context().close();
});

await test('сноски в docx: footnotes.xml и endnotes.xml туда и обратно, текст с форматированием, без потерь', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const note = (t, end = false) => s.nodes.footnote.create({ end, content: [s.nodes.paragraph.create(null, [s.text('См. '), s.text(t, [s.marks.em.create()])]).toJSON()] });
    const doc = s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст'), note('Иванов И. И.'), s.text(' дальше'), note('второй'), note('конец', true)])]);
    const bytes = E.exportDocx(doc, E.getMeta(), 'x');
    const f = E.unzip(bytes), dec = (n) => f[n] ? new TextDecoder().decode(f[n]) : '';
    const back = E.importDocx(bytes);
    return { doc: dec('word/document.xml'), fn: dec('word/footnotes.xml'), en: dec('word/endnotes.xml'), rels: dec('word/_rels/document.xml.rels'), ct: dec('[Content_Types].xml'),
      same: back.doc.eq(doc), back: JSON.stringify(back.doc.toJSON()).slice(0, 400), lossy: back.meta.lossy };
  });
  ok(r.doc.includes('<w:footnoteReference w:id="1"/>') && r.doc.includes('<w:footnoteReference w:id="2"/>') && r.doc.includes('<w:endnoteReference w:id="1"/>'), 'ссылки в тексте');
  ok(r.fn.includes('w:type="separator" w:id="-1"') && r.fn.includes('<w:footnote w:id="2">'), 'часть сносок с разделителями');
  ok(/<w:footnote w:id="1"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"\/><\/w:rPr><w:footnoteRef\/><\/w:r>/.test(r.fn), 'номер в начале текста сноски');
  ok(r.fn.includes('<w:i/>'), 'курсив в сноске');
  ok(r.en.includes('<w:endnoteRef/>'), 'концевые');
  ok(r.rels.includes('/footnotes" Target="footnotes.xml"') && r.ct.includes('/word/footnotes.xml'), 'связи и типы');
  eq(r.lossy, [], 'без потерь');
  ok(r.same, `документ тот же после круга: ${r.back}`);
  await p.context().close();
});
// --- Оглавление
const tocRows = (p) => p.evaluate(() => [...document.querySelectorAll('.ProseMirror .toc-row')].map((r) => [Number(r.dataset.level), r.querySelector('.toc-text').textContent, r.querySelector('.toc-page').textContent]));
await test('оглавление: строится по заголовкам, номера страниц и строки обновляются сами, щелчок ведёт к заголовку', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t)), H = (l, t) => s.nodes.heading.create({ level: l }, s.text(t));
    const filler = Array.from({ length: 45 }, (_, i) => P('Строка текста номер ' + i));
    E.loadDoc(s.nodes.doc.create(null, [P('Титул'), H(1, 'Введение'), P('Текст'), H(2, 'Цели'), H(4, 'Глубокий уровень'), ...filler, H(1, 'Основная часть')]), E.getMeta(), 'toc');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1)));
  });
  await p.click('#tabs button.tab:text-is("Вставка")');
  await p.selectOption('select[data-command="insert.toc"]', '3');
  await p.waitForSelector('.ProseMirror .toc-row');
  await p.waitForTimeout(300);
  const rows = await tocRows(p);
  eq(rows.map((r) => r.slice(0, 2)), [[1, 'Введение'], [2, 'Цели'], [1, 'Основная часть']], 'уровни 1–3, четвёртый не входит');
  eq(await p.evaluate(() => window.ens.view.state.doc.child(0).textContent), 'СОДЕРЖАНИЕ', 'заголовок «СОДЕРЖАНИЕ»');
  ok(rows[0][2] === '1' && Number(rows[2][2]) >= 2, `номера страниц: ${JSON.stringify(rows)}`);
  // Новый заголовок появляется в оглавлении сам.
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.view.dispatch(E.view.state.tr.insert(E.view.state.doc.content.size, s.nodes.heading.create({ level: 1 }, s.text('Заключение')))); });
  await p.waitForTimeout(200);
  eq((await tocRows(p)).map((r) => r[1]), ['Введение', 'Цели', 'Основная часть', 'Заключение'], 'новая строка');
  // Правка текста заголовка.
  await p.evaluate(() => { const E = window.ens; let at = 0; E.view.state.doc.forEach((n, pos) => { if (n.textContent === 'Цели') at = pos; }); E.view.dispatch(E.view.state.tr.insertText(' и задачи', at + 5)); });
  await p.waitForTimeout(200);
  eq((await tocRows(p))[1][1], 'Цели и задачи', 'текст строки обновлён');
  // Номер страницы сдвигается, если выше вставить разрыв страницы.
  const before = Number((await tocRows(p))[2][2]);
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.view.dispatch(E.view.state.tr.insert(4 + 13, s.nodes.paragraph.create({ pageBreakBefore: true }, s.text('Новая страница')))); });
  await p.waitForFunction((b) => Number(document.querySelectorAll('.ProseMirror .toc-row')[2]?.querySelector('.toc-page').textContent) === b + 1, before, { timeout: 5000 });
  // Щелчок по строке — переход к заголовку.
  await p.click('.ProseMirror .toc-row:nth-child(3) .toc-text');
  const at = await p.evaluate(() => { const { $from } = window.ens.view.state.selection; return $from.parent.textContent; });
  eq(at, 'Основная часть', 'курсор в заголовке');
  // Повторная команда меняет уровни, а не вставляет второе оглавление.
  await p.evaluate(() => window.ens.run('insert.toc', '1'));
  await p.waitForTimeout(200);
  eq(await p.evaluate(() => { let n = 0; window.ens.view.state.doc.forEach((x) => { if (x.type.name === 'toc') n++; }); return n; }), 1, 'одно оглавление');
  eq((await tocRows(p)).map((r) => r[1]), ['Введение', 'Основная часть', 'Заключение'], 'только уровень 1');
  await p.context().close();
});
await test('оглавление в docx: поле TOC с готовыми строками туда и обратно, оглавление Word читается', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t)), H = (l, t) => s.nodes.heading.create({ level: l }, s.text(t));
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.toc.create({ levels: 2 }), H(1, 'Первый'), P('текст'), H(2, 'Второй')]), E.getMeta(), 'toc');
  });
  await p.waitForSelector('.ProseMirror .toc-row');
  await p.waitForTimeout(200);
  const r = await p.evaluate(() => {
    const E = window.ens;
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    return { xml, same: back.doc.eq(E.view.state.doc), back: back.doc.toJSON(), lossy: back.meta.lossy };
  });
  ok(r.xml.includes('<w:docPartGallery w:val="Table of Contents"/>'), 'блок оглавления Word');
  ok(r.xml.includes('<w:instrText xml:space="preserve"> TOC \\o "1-2" \\u </w:instrText>'), 'поле TOC с уровнями');
  ok(/Первый<\/w:t><\/w:r><w:r><w:tab\/><\/w:r><w:r><w:t>1<\/w:t>/.test(r.xml), 'строка с номером страницы');
  ok(r.xml.includes('w:leader="dot"'), 'точки до номера');
  ok(r.same, `документ тот же после круга: ${JSON.stringify(r.back).slice(0, 300)}`);
  eq(r.lossy, [], 'без потерь');
  await p.context().close();
});
// --- Подписи (названия) рисунков и таблиц
const shownCaptions = (p) => p.evaluate(() => [...document.querySelectorAll('.ProseMirror p')].filter((e) => e.querySelector('span.seq'))
  .map((e) => [...e.childNodes].map((n) => n.nodeType === 3 ? n.textContent : n.classList?.contains('seq') ? n.getAttribute('data-n') : n.textContent).join('')));
await test('подписи: «Таблица N» над таблицей, «Рисунок N» под рисунком, номера пересчитываются сами', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const cell = (t) => s.nodes.table_cell.create(null, P(t));
    const T = s.nodes.table.create(null, [s.nodes.table_row.create(null, [cell('А'), cell('Б')])]);
    const img = s.nodes.paragraph.create(null, s.nodes.image.create({ src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', width: 40, height: 40 }));
    E.loadDoc(s.nodes.doc.create(null, [P('Текст'), T, img, P('Конец')]), E.getMeta(), 'cap');
    // Курсор в таблице.
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 11)));
  });
  await p.evaluate(() => window.ens.run('insert.caption'));
  await p.waitForSelector('.caption-dialog');
  eq(await p.$eval('.caption-dialog select[aria-label="Подпись"]', (s) => s.value), 'Таблица', 'в таблице — «Таблица»');
  eq(await p.$eval('.caption-dialog select[aria-label="Положение"]', (s) => s.value), 'above', 'над таблицей (ГОСТ)');
  await p.fill('.caption-dialog input[aria-label="Текст подписи"]', 'Исходные данные');
  eq(await p.textContent('.caption-preview'), 'Таблица 1 – Исходные данные', 'предпросмотр');
  await p.click('.caption-dialog button.primary');
  // Курсор у рисунка.
  await p.evaluate(() => { const E = window.ens, d = E.view.state.doc; let at = 0; d.descendants((n, pos) => { if (n.type.name === 'image') at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(d, at))); });
  await p.evaluate(() => window.ens.run('insert.caption'));
  await p.waitForSelector('.caption-dialog');
  eq(await p.$eval('.caption-dialog select[aria-label="Положение"]', (s) => s.value), 'below', 'под рисунком');
  await p.fill('.caption-dialog input[aria-label="Текст подписи"]', 'Схема');
  await p.keyboard.press('Enter');
  eq(await shownCaptions(p), ['Таблица 1 – Исходные данные', 'Рисунок 1 – Схема'], 'подписи вставлены');
  const r = await p.evaluate(() => { const d = window.ens.view.state.doc; return [d.child(1).type.name, d.child(1).attrs.align, d.child(2).type.name, d.child(4).type.name, d.child(4).attrs.align]; });
  eq(r, ['paragraph', null, 'table', 'paragraph', 'center'], 'место и выравнивание по ГОСТ');
  // Ещё одна таблица выше первой — номера ниже сдвигаются сами.
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1))); });
  await p.evaluate(() => window.ens.run('insert.caption'));
  await p.waitForSelector('.caption-dialog');
  await p.selectOption('.caption-dialog select[aria-label="Подпись"]', 'Таблица');
  await p.selectOption('.caption-dialog select[aria-label="Положение"]', 'above');
  await p.fill('.caption-dialog input[aria-label="Текст подписи"]', 'Новая');
  await p.click('.caption-dialog button.primary');
  eq(await shownCaptions(p), ['Таблица 1 – Новая', 'Таблица 2 – Исходные данные', 'Рисунок 1 – Схема'], 'номера пересчитаны');
  await p.keyboard.press('Control+KeyZ');
  eq(await shownCaptions(p), ['Таблица 1 – Исходные данные', 'Рисунок 1 – Схема'], 'отмена возвращает номера');
  await p.context().close();
});
await test('подписи в docx: поле SEQ с числом туда и обратно, поля SEQ из Word читаются', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const cap = (name, t) => s.nodes.paragraph.create(null, [s.text(name + ' '), s.nodes.seq.create({ name }), s.text(' – ' + t)]);
    const doc = s.nodes.doc.create(null, [cap('Рисунок', 'один'), cap('Таблица', 'первая'), cap('Рисунок', 'два')]);
    const bytes = E.exportDocx(doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    // Сложное поле из Word: begin / instr / separate / результат / end.
    const files = E.unzip(bytes);
    files['word/document.xml'] = new TextEncoder().encode(xml.replace('<w:fldSimple w:instr=" SEQ Рисунок \\* ARABIC "><w:r><w:t>1</w:t></w:r></w:fldSimple>',
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> SEQ Рисунок \\* ARABIC </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'));
    const word = E.importDocx(E.zip(files));
    E.loadDoc(word.doc, word.meta, 'w');
    return { xml, same: back.doc.eq(doc), lossy: back.meta.lossy, wordLossy: word.meta.lossy, caps: E.listCaptions().map((c) => [c.name, c.n, c.text]) };
  });
  ok(r.xml.includes('<w:fldSimple w:instr=" SEQ Рисунок \\* ARABIC "><w:r><w:t>2</w:t>'), 'второй рисунок записан с числом 2');
  ok(r.xml.includes('SEQ Таблица'), 'таблица');
  ok(r.same, 'документ тот же после круга');
  eq([r.lossy, r.wordLossy], [[], []], 'без потерь');
  eq(r.caps, [['Рисунок', 1, 'один'], ['Таблица', 1, 'первая'], ['Рисунок', 2, 'два']], 'сложное поле SEQ → номер, число пересчитано');
  await p.context().close();
});
await test('поля без separate: номер страницы в колонтитуле читается и сохраняется, чужое поле — с предупреждением', async () => {
  const p = await page();
  const r = await p.evaluate((guide) => {
    const E = window.ens, s = E.schema;
    const kinds = (json) => { const out = []; const walk = (n) => { if (n.type === 'field') out.push(n.attrs.kind); n.content?.forEach(walk); }; if (json) walk(json); return out; };
    const g = E.importDocx(new Uint8Array(guide));
    const files = E.unzip(E.exportDocx(s.nodes.doc.create(null, [s.nodes.paragraph.create()]), E.getMeta(), 'x'));
    const run = (x) => `<w:r>${x}</w:r>`, ch = (t) => run(`<w:fldChar w:fldCharType="${t}"/>`), instr = (t) => run(`<w:instrText xml:space="preserve"> ${t} </w:instrText>`);
    const bare = (t) => ch('begin') + instr(t) + ch('end');
    const read = (body) => {
      files['word/document.xml'] = new TextEncoder().encode(new TextDecoder().decode(files['word/document.xml']).replace(/<w:body>[\s\S]*<w:sectPr/, `<w:body><w:p>${body}</w:p><w:sectPr`));
      const d = E.importDocx(E.zip(files));
      return { kinds: kinds(d.doc.toJSON()), text: d.doc.textContent, lossy: d.meta.lossy };
    };
    // Поле PAGE внутри инструкции другого поля на лист не выносится.
    const nested = ch('begin') + instr('IF') + bare('PAGE') + ch('separate') + run('<w:t>итог</w:t>') + ch('end');
    return { guide: kinds(g.meta.hf.footer), own: read(run('<w:t>стр. </w:t>') + bare('PAGE') + bare('NUMPAGES')), date: read(bare('DATE')), nested: read(nested), one: read(run('<w:fldChar w:fldCharType="begin"/><w:instrText> PAGE </w:instrText><w:fldChar w:fldCharType="separate"/><w:t>1</w:t><w:fldChar w:fldCharType="end"/>')) };
  }, [...readFileSync(join(root, '../../docs/export/ENS-Office-User-Guide.docx'))]);
  eq(r.guide, ['page'], 'колонтитул руководства');
  eq([r.own.kinds, r.own.lossy], [['page', 'pages'], []], 'оба номера');
  eq([r.one.kinds, r.one.text], [['page'], ''], 'всё поле в одном фрагменте');
  eq(r.date.lossy.length, 1, 'о неподдержанном поле предупреждаем');
  eq([r.nested.kinds, r.nested.text], [[], 'итог'], 'вложенное поле не показывается');
  await p.context().close();
});
// --- Закладки
const BM_SETUP = () => {
  const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
  E.loadDoc(s.nodes.doc.create(null, [P('Введение к документу'), P('Глава первая: цели'), P('Заключение и выводы')]), E.getMeta(), 'bm');
};
const caret = (p) => p.evaluate(() => window.ens.view.state.selection.from);
await test('закладки: добавить из окна, перейти, ссылка «Место в документе», Ctrl+щелчок ведёт к закладке', async () => {
  const p = await page();
  await p.evaluate(BM_SETUP);
  // Выделяем «Глава первая» и вставляем закладку: имя подсказано из текста.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 23, 35))); });
  await p.keyboard.press('Control+Shift+F5');
  await p.waitForSelector('.bookmark-dialog');
  eq(await p.$eval('.bookmark-dialog input[type=text]', (i) => i.value), 'Глава_первая', 'имя по выделению');
  await p.fill('.bookmark-dialog input[type=text]', 'Цели');
  await p.click('.bookmark-dialog button:has-text("Добавить")');
  const bms = await p.evaluate(() => window.ens.listBookmarks());
  eq(bms.map((b) => [b.name, b.context]), [['Цели', 'Глава первая: цели']], 'закладка в начале выделения');
  // Неверное имя.
  await p.evaluate(() => window.ens.run('insert.bookmark'));
  await p.fill('.bookmark-dialog input[type=text]', '1 неверное');
  await p.click('.bookmark-dialog button:has-text("Добавить")');
  ok((await p.textContent('.bookmark-dialog .bm-status')).includes('начинается с буквы'), 'проверка имени');
  // Перейти из списка.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1))); });
  await p.selectOption('.bookmark-dialog .bm-list', 'Цели');
  await p.click('.bookmark-dialog button:has-text("Перейти")');
  eq(await caret(p), bms[0].pos + 1, 'курсор у закладки');
  // Ссылка на закладку из окна «Гиперссылка».
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1, 9))); });
  await p.keyboard.press('Control+KeyK');
  await p.selectOption('select[aria-label="Место в документе"]', '#Цели');
  await p.click('#dialog button:has-text("Применить")');
  const href = await p.evaluate(() => { const n = window.ens.view.state.doc.nodeAt(2); return n.marks.find((m) => m.type.name === 'link')?.attrs.href; });
  eq(href, '#Цели', 'ссылка на закладку');
  // Ctrl+щелчок по ссылке — переход к закладке.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 50))); });
  const box = await p.$eval('.ProseMirror a[href="#Цели"]', (a) => { const r = a.getBoundingClientRect(); return { x: r.x + 5, y: r.y + r.height / 2 }; });
  await p.keyboard.down('Control');
  await p.mouse.click(box.x, box.y);
  await p.keyboard.up('Control');
  eq(await caret(p), bms[0].pos + 1, 'Ctrl+щелчок перешёл к закладке');
  await p.context().close();
});
await test('закладки: переименование обновляет ссылки, удаление предупреждает и показывает ссылки без цели', async () => {
  const p = await page();
  await p.evaluate(BM_SETUP);
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, st = E.view.state;
    const tr = st.tr.insert(23, s.nodes.bookmark.create({ name: 'Цели' }));
    tr.addMark(1, 9, s.marks.link.create({ href: '#Цели' }));
    E.view.dispatch(tr.setMeta('addToHistory', false));
  });
  await p.evaluate(() => window.ens.run('insert.bookmark'));
  await p.selectOption('.bookmark-dialog .bm-list', 'Цели');
  ok((await p.$eval('.bookmark-dialog .bm-list option', (o) => o.textContent)).includes('ссылок: 1'), 'в списке видно число ссылок');
  await p.fill('.bookmark-dialog input[type=text]', 'Задачи');
  await p.click('.bookmark-dialog button:has-text("Переименовать")');
  const r = await p.evaluate(() => ({ names: window.ens.listBookmarks().map((b) => b.name), href: window.ens.view.state.doc.nodeAt(2).marks.find((m) => m.type.name === 'link').attrs.href }));
  eq(r, { names: ['Задачи'], href: '#Задачи' }, 'ссылка переименована вместе с закладкой');
  await p.selectOption('.bookmark-dialog .bm-list', 'Задачи');
  await p.click('.bookmark-dialog button:has-text("Удалить")');
  await p.waitForSelector('#dialog button:has-text("Отмена")');
  ok((await p.textContent('#dialog')).includes('ведут ссылки: 1'), 'предупреждение о ссылках');
  await p.click('#dialog button.danger:has-text("Удалить")');
  await p.waitForSelector('.bookmark-dialog');
  eq(await p.evaluate(() => window.ens.listBookmarks().length), 0, 'удалена');
  ok((await p.textContent('.bookmark-dialog .bm-broken')).includes('Ссылки без цели: 1'), 'список ссылок без цели');
  await p.click('.bookmark-dialog .bm-broken-item');
  eq(await p.evaluate(() => { const { from, to } = window.ens.view.state.selection; return [from, to]; }), [1, 9], 'переход к битой ссылке');
  await p.keyboard.press('Control+KeyZ');
  eq(await p.evaluate(() => window.ens.listBookmarks().map((b) => b.name)), ['Задачи'], 'отмена возвращает закладку');
  await p.context().close();
});
await test('закладки: docx туда и обратно, _GoBack не переносится, повтор имени при вставке убирается', async () => {
  const p = await page();
  await p.evaluate(BM_SETUP);
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    E.view.dispatch(E.view.state.tr.insert(23, s.nodes.bookmark.create({ name: 'Цели' })).insert(1, s.nodes.bookmark.create({ name: '_Toc1' })).addMark(2, 10, s.marks.link.create({ href: '#Цели' })));
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    let xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    // Файл из Word: служебная закладка _GoBack.
    const files = E.unzip(bytes);
    files['word/document.xml'] = new TextEncoder().encode(xml.replace('<w:bookmarkStart w:id="0" w:name="_Toc1"/>', '<w:bookmarkStart w:id="0" w:name="_GoBack"/>'));
    const zipped = E.zip(files);
    return { xml, names: [], back: back.doc.toJSON(), now: E.view.state.doc.toJSON(), lossy: back.meta.lossy, goBack: E.importDocx(zipped).doc.toJSON() };
  });
  ok(/<w:bookmarkStart w:id="\d+" w:name="Цели"\/><w:bookmarkEnd w:id="\d+"\/>/.test(r.xml), 'w:bookmarkStart/End');
  ok(r.xml.includes('<w:hyperlink w:anchor="Цели"'), 'ссылка на закладку — w:anchor');
  eq(r.back, r.now, 'документ тот же после круга');
  eq(r.lossy, [], 'без потерь');
  ok(!JSON.stringify(r.goBack).includes('_GoBack'), '_GoBack не переносится');
  // Повтор имени: вставка копии абзаца с закладкой.
  const names = await p.evaluate(() => {
    const E = window.ens, st = E.view.state, para = st.doc.child(1);
    E.view.dispatch(st.tr.insert(st.doc.content.size, para));
    return window.ens.listBookmarks().map((b) => b.name);
  });
  eq(names, ['_Toc1', 'Цели'], 'одна закладка на имя');
  await p.context().close();
});

// --- Сравнение документов и исправления
const REV_SETUP = () => {
  const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, t ? s.text(t) : null);
  const A = s.nodes.doc.create(null, [P('Мама мыла раму вчера.'), P('Этот абзац удалят.'), P('Общий конец.')]);
  const B = s.nodes.doc.create(null, [P('Мама мыла окно вчера вечером.'), P('Общий конец.'), P('Новый абзац.')]);
  const m = E.getMeta();
  window.__rev = { A, B, meta: m };
  const res = E.compareSides({ doc: A, meta: m, name: 'a.docx' }, { doc: B, meta: m, name: 'b.docx' }, 'Рецензент', new Date('2026-11-17T10:00:00Z'));
  E.loadDoc(res.doc, res.meta, res.name);
  return { ins: res.inserted, del: res.deleted };
};
const docText = (p) => p.evaluate(() => { const d = window.ens.view.state.doc; return d.textBetween(0, d.content.size, '|'); });
await test('сравнение: правки по словам, целые абзацы, «было / стало» совпадают с исходниками', async () => {
  const p = await page();
  const n = await p.evaluate(REV_SETUP);
  ok(n.ins >= 2 && n.del >= 2, `исправлений мало: ${JSON.stringify(n)}`);
  const r = await p.evaluate(() => {
    const E = window.ens, revs = E.listRevisions(), doc = E.view.state.doc;
    const text = (x) => doc.textBetween(x.from, x.to, '|');
    return { revs: revs.map((x) => [x.kind, text(x), x.author]),
      ins: [...document.querySelectorAll('.ProseMirror ins.rev-ins')].map((e) => e.textContent),
      del: [...document.querySelectorAll('.ProseMirror del.rev-del')].map((e) => e.textContent),
      blocks: [...document.querySelectorAll('.ProseMirror [data-rev-block]')].map((e) => e.dataset.revBlock) };
  });
  ok(r.revs.some(([k, t]) => k === 'del' && t === 'раму') && r.revs.some(([k, t]) => k === 'ins' && t === 'окно'), `по словам: ${JSON.stringify(r.revs)}`);
  ok(r.revs.some(([k, t]) => k === 'ins' && t.includes('вечером')), 'вставка в конце абзаца');
  ok(r.revs.every(([, , a]) => a === 'Рецензент'), 'автор правок');
  eq(r.blocks.sort(), ['del', 'ins'], 'удалённый и новый абзацы помечены целиком');
  ok(!r.revs.some(([, t]) => t.includes('Мама')), 'общие слова не помечены');
  // «Было» и «Стало»: видимый текст листа совпадает с исходниками.
  const visible = () => p.evaluate(() => [...document.querySelectorAll('.ProseMirror > *')].filter((e) => e.offsetParent !== null || getComputedStyle(e).display !== 'none').map((e) => e.innerText.trim()).filter(Boolean).join('|'));
  await p.evaluate(() => window.ens.run('rev.view', 'original'));
  eq(await visible(), 'Мама мыла раму вчера.|Этот абзац удалят.|Общий конец.', 'было');
  await p.evaluate(() => window.ens.run('rev.view', 'final'));
  eq(await visible(), 'Мама мыла окно вчера вечером.|Общий конец.|Новый абзац.', 'стало');
  await p.evaluate(() => window.ens.run('rev.view', 'markup'));
  eq(await p.evaluate(() => window.ens.revView()), 'markup', 'режим исправлений');
  await p.context().close();
});
await test('исправления: принять и отклонить по одной, принять все = новая редакция, отклонить все = старая', async () => {
  const p = await page();
  await p.evaluate(REV_SETUP);
  const count = () => p.evaluate(() => window.ens.listRevisions().length);
  const total = await count();
  // Курсор в начало: первое исправление — удаление «раму». Отклоняем его — слово остаётся без пометки.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1))); });
  await p.evaluate(() => window.ens.run('rev.reject'));
  eq(await count(), total - 1, 'одно исправление снято');
  ok((await docText(p)).startsWith('Мама мыла раму'), `«раму» осталось: ${await docText(p)}`);
  // Следующее (выделено автоматически) — вставка «окно»; принимаем.
  const sel = await p.evaluate(() => { const E = window.ens, { from, to } = E.view.state.selection; return E.view.state.doc.textBetween(from, to); });
  eq(sel, 'окно', 'после решения выделено следующее исправление');
  await p.keyboard.press('Control+Alt+KeyA');
  eq(await count(), total - 2, 'Ctrl+Alt+A принимает');
  ok((await docText(p)).startsWith('Мама мыла рамуокно'), await docText(p)); // пробел общий: «раму» отклонено, «окно» принято
  await p.keyboard.press('Control+KeyZ');
  eq(await count(), total - 1, 'отмена возвращает исправление');
  // Все сразу.
  await p.evaluate(() => window.ens.run('rev.acceptAll'));
  eq(await count(), 0, 'исправлений не осталось');
  eq(await docText(p), 'Мама мыла рамуокно вчера вечером.|Общий конец.|Новый абзац.', 'принято всё (кроме отклонённого)');
  await p.evaluate(REV_SETUP);
  await p.evaluate(() => window.ens.run('rev.acceptAll'));
  eq(await docText(p), 'Мама мыла окно вчера вечером.|Общий конец.|Новый абзац.', 'принять все = новая редакция');
  await p.evaluate(REV_SETUP);
  await p.evaluate(() => window.ens.run('rev.rejectAll'));
  eq(await docText(p), 'Мама мыла раму вчера.|Этот абзац удалят.|Общий конец.', 'отклонить все = старая редакция');
  eq(await p.evaluate(() => window.ens.view.state.doc.toJSON()), await p.evaluate(() => window.__rev.A.toJSON()), 'старая редакция совпадает узел в узел');
  await p.context().close();
});
await test('исправления: таблицы и списки сравниваются по ячейкам, целиком новая таблица отклоняется целиком', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, t ? s.text(t) : null);
    const cell = (t) => s.nodes.table_cell.create(null, P(t));
    const row = (...t) => s.nodes.table_row.create(null, t.map(cell));
    const T = (...rows) => s.nodes.table.create(null, rows);
    const li = (t) => s.nodes.list_item.create(null, P(t));
    const A = s.nodes.doc.create(null, [P('Начало'), T(row('Яблоко', '10'), row('Груша', '5')), s.nodes.bullet_list.create(null, [li('первый'), li('второй')])]);
    const B = s.nodes.doc.create(null, [P('Начало'), T(row('Яблоко', '12'), row('Груша', '5'), row('Слива', '7')), s.nodes.bullet_list.create(null, [li('первый пункт'), li('второй')]), T(row('Новая', 'таблица'))]);
    const m = E.getMeta();
    const res = E.compareSides({ doc: A, meta: m, name: 'a' }, { doc: B, meta: m, name: 'b' }, 'Я');
    E.loadDoc(res.doc, res.meta, res.name);
    const doc = E.view.state.doc, revs = E.listRevisions().map((x) => [x.kind, doc.textBetween(x.from, x.to, '|')]);
    const tables = () => { let n = 0; E.view.state.doc.descendants((x) => { if (x.type.name === 'table') n++; }); return n; };
    const before = tables();
    E.run('rev.rejectAll');
    return { revs, before, after: tables(), text: E.view.state.doc.textBetween(0, E.view.state.doc.content.size, '|'), A: A.toJSON(), now: E.view.state.doc.toJSON() };
  });
  ok(r.revs.some(([k, t]) => k === 'del' && t === '10') && r.revs.some(([k, t]) => k === 'ins' && t === '12'), `правка в ячейке: ${JSON.stringify(r.revs)}`);
  ok(r.revs.some(([k, t]) => k === 'ins' && t.includes('Слива')), 'новая строка');
  ok(r.revs.some(([k, t]) => k === 'ins' && t.trim() === 'пункт'), 'правка в пункте списка');
  eq([r.before, r.after], [2, 1], 'новая таблица убрана целиком при отклонении');
  eq(r.now, r.A, 'отклонить все = исходный документ');
  await p.context().close();
});
await test('исправления в docx: w:ins/w:del туда и обратно, исправления Word читаются', async () => {
  const p = await page();
  await p.evaluate(REV_SETUP);
  const r = await p.evaluate(() => {
    const E = window.ens, before = E.listRevisions().map((x) => [x.kind, x.author, E.view.state.doc.textBetween(x.from, x.to, '|')]);
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    E.loadDoc(back.doc, back.meta, 'back');
    const after = E.listRevisions().map((x) => [x.kind, x.author, E.view.state.doc.textBetween(x.from, x.to, '|')]);
    return { xml, before, after, lossy: back.meta.lossy, same: back.doc.eq(window.__cmpDoc ?? back.doc) };
  });
  ok(/<w:ins w:id="\d+" w:author="Рецензент" w:date="2026-11-17T10:00:00Z">/.test(r.xml), 'w:ins с автором и датой');
  ok(/<w:del [^>]*><w:r>(<w:rPr>.*?<\/w:rPr>)?<w:delText xml:space="preserve">раму<\/w:delText>/.test(r.xml), 'удалённое — w:delText');
  ok(/<w:pPr><w:rPr><w:del [^>]*\/><\/w:rPr><\/w:pPr>/.test(r.xml), 'знак удалённого абзаца');
  eq(r.lossy, [], 'без потерь');
  eq(r.after, r.before, 'исправления те же после открытия');
  // Принять все в прочитанном файле — новая редакция.
  await p.evaluate(() => window.ens.run('rev.acceptAll'));
  eq(await docText(p), 'Мама мыла окно вчера вечером.|Общий конец.|Новый абзац.', 'после круга принимаются как раньше');
  await p.context().close();
});
// --- Режим «Исправления»

const trackStart = async (paras) => {
  const p = await page();
  await p.evaluate((list) => {
    const E = window.ens, s = E.schema;
    E.loadDoc(s.nodes.doc.create(null, list.map((t) => s.nodes.paragraph.create(null, t ? s.text(t) : null))), E.getMeta(), 'x');
    E.run('rev.track');
    E.view.focus();
  }, paras);
  return p;
};
const setSel = (p, from, to = from) => p.evaluate(([a, b]) => {
  const E = window.ens;
  E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, a, b)));
  E.view.focus();
}, [from, to]);
/** Абзацы как строки: [+вставлено+], [-удалено-], в конце ¶+ / ¶- для знака абзаца. */
const marked = (p) => p.evaluate(() => {
  const out = [];
  window.ens.view.state.doc.descendants((n) => {
    if (!n.isTextblock) return true;
    let s = '', cur = '';
    n.forEach((c) => {
      const k = c.marks.some((m) => m.type.name === 'ins') ? '+' : c.marks.some((m) => m.type.name === 'del') ? '-' : '';
      if (k !== cur) { s += (cur ? cur + ']' : '') + (k ? '[' + k : ''); cur = k; }
      s += c.text ?? '*';
    });
    if (cur) s += cur + ']';
    if (n.attrs.rev) s += n.attrs.rev.kind === 'ins' ? '¶+' : '¶-';
    out.push(s);
    return false;
  });
  return out;
});
const resolveCheck = async (p, accept, want, what) => {
  await p.evaluate((a) => window.ens.run(a), accept ? 'rev.acceptAll' : 'rev.rejectAll');
  eq(await marked(p), want, what);
  await p.keyboard.press('Control+KeyZ');
};

await test('режим исправлений: ввод, Backspace, Delete, замена выделенного и отмена', async () => {
  const p = await trackStart(['Мама мыла раму']);
  await setSel(p, 15);
  await p.keyboard.type(' утром');
  eq(await marked(p), ['Мама мыла раму[+ утром+]'], 'вставка');
  await p.keyboard.press('Backspace');
  eq(await marked(p), ['Мама мыла раму[+ утро+]'], 'своё вставленное удаляется насовсем');
  await setSel(p, 5);
  await p.keyboard.press('Backspace');
  await p.keyboard.press('Backspace');
  eq(await marked(p), ['Ма[-ма-] мыла раму[+ утро+]'], 'Backspace зачёркивает и идёт влево');
  await p.keyboard.press('Delete');
  await p.keyboard.press('Delete');
  eq(await marked(p), ['Ма[-ма-] мыла раму[+ утро+]'], 'Delete по уже удалённому только двигает курсор');
  await p.keyboard.press('Delete');
  eq(await marked(p), ['Ма[-ма -]мыла раму[+ утро+]'], 'Delete зачёркивает вправо');
  await setSel(p, 11, 15);
  await p.keyboard.type('окно');
  eq(await marked(p), ['Ма[-ма -]мыла [-раму-][+окно утро+]'], 'замена выделенного');
  await resolveCheck(p, true, ['Мамыла окно утро'], 'принять все');
  await resolveCheck(p, false, ['Мама мыла раму'], 'отклонить все');
  for (let i = 0; i < 12; i++) await p.keyboard.press('Control+KeyZ');
  eq(await marked(p), ['Мама мыла раму'], 'отмена возвращает исходное без пометок');
});

await test('режим исправлений: Enter и склейка абзацев отклоняются и принимаются', async () => {
  const p = await trackStart(['Один два', 'Три']);
  await setSel(p, 6);
  await p.keyboard.press('Enter');
  eq(await marked(p), ['Один ¶+', 'два', 'Три'], 'разрыв абзаца');
  await resolveCheck(p, false, ['Один два', 'Три'], 'отклонённый Enter склеивает');
  await resolveCheck(p, true, ['Один ', 'два', 'Три'], 'принятый остаётся');
  await p.keyboard.press('Control+KeyZ');
  eq(await marked(p), ['Один два', 'Три'], 'отмена Enter');
  await setSel(p, 11);
  await p.keyboard.press('Backspace');
  eq(await marked(p), ['Один два¶-', 'Три'], 'склейка только отмечается');
  await resolveCheck(p, true, ['Один дваТри'], 'принять склейку');
  await resolveCheck(p, false, ['Один два', 'Три'], 'отклонить склейку');
  await setSel(p, 14);
  await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  await p.keyboard.type('Четыре');
  await resolveCheck(p, false, ['Один два', 'Три'], 'новые абзацы уходят');
  await p.keyboard.press('Control+KeyA');
  await p.keyboard.press('Delete');
  await resolveCheck(p, false, ['Один два', 'Три'], 'удаление всего отклоняется');
});

await test('режим исправлений: круг DOCX дважды — пометки и w:trackRevisions на месте', async () => {
  const p = await trackStart(['Один два', 'Три четыре']);
  await setSel(p, 5);
  await p.keyboard.press('Enter');
  await p.keyboard.type('новое ');
  await setSel(p, 22, 26);
  await p.keyboard.press('Delete');
  const before = await marked(p);
  for (let i = 0; i < 2; i++) {
    const r = await p.evaluate(() => {
      const E = window.ens, bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
      const set = new TextDecoder().decode(E.unzip(bytes)['word/settings.xml']);
      const back = E.importDocx(bytes);
      E.loadDoc(back.doc, back.meta, 'back');
      return { set, on: back.meta.trackChanges, lossy: back.meta.lossy };
    });
    ok(r.set.includes('<w:trackRevisions/>') && r.on, 'режим сохранён в файле');
    eq(r.lossy, [], 'без потерь');
    eq(await marked(p), before, 'пометки после круга');
  }
  await p.evaluate(() => window.ens.run('rev.rejectAll'));
  eq(await marked(p), ['Один два', 'Три четыре'], 'после круга отклоняется в исходное');
});

await test('режим исправлений: вставка абзацев, удаление строки таблицы и целой таблицы', async () => {
  const p = await trackStart(['Начало конец']);
  await setSel(p, 8);
  await p.evaluate(() => window.ens.view.pasteHTML('<p>раз</p><p>два</p><p>три</p>'));
  await resolveCheck(p, false, ['Начало конец'], 'отклонить вставку абзацев');
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const row = (a, b) => s.nodes.table_row.create(null, [s.nodes.table_cell.create(null, P(a)), s.nodes.table_cell.create(null, P(b))]);
    E.loadDoc(s.nodes.doc.create(null, [P('до'), s.nodes.table.create(null, [row('а', 'б'), row('в', 'г')]), P('после')]), E.getMeta(), 't');
    let at = 0;
    E.view.state.doc.descendants((n, pos) => { if (n.textContent === 'в' && n.type.name === 'table_cell') at = pos + 2; });
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, at)));
    E.run('table.delRow');
  });
  eq(await marked(p), ['до', 'а', 'б', '[-в-]¶-', '[-г-]¶-', 'после'], 'строка зачёркнута');
  await resolveCheck(p, true, ['до', 'а', 'б', 'после'], 'принять — строка уходит');
  await p.evaluate(() => { const E = window.ens, v = E.view; v.dispatch(v.state.tr.delete(0, v.state.doc.content.size)); });
  await resolveCheck(p, false, ['до', 'а', 'б', 'в', 'г', 'после'], 'отклонить удаление всего с таблицей');
});

await test('исправления форматирования из Word: читаются, переживают круг DOCX, принимаются и отклоняются', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema, enc = new TextEncoder();
    const files = E.unzip(E.exportDocx(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('x'))]), E.getMeta(), 'x'));
    const W = 'w:author="Пётр" w:date="2026-12-01T10:00:00Z"';
    const body = `<w:p><w:pPr><w:jc w:val="center"/><w:pPrChange w:id="1" ${W}><w:pPr><w:jc w:val="right"/></w:pPr></w:pPrChange></w:pPr>` +
      `<w:r><w:rPr><w:b/><w:sz w:val="32"/><w:rPrChange w:id="2" ${W}><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>Жирный</w:t></w:r><w:r><w:t xml:space="preserve"> обычный</w:t></w:r></w:p>`;
    files['word/document.xml'] = enc.encode(new TextDecoder().decode(files['word/document.xml']).replace(/<w:body>.*<w:sectPr>/s, `<w:body>${body}<w:sectPr>`));
    const look = () => {
      const d = E.view.state.doc.firstChild;
      return [d.attrs.align, d.firstChild.marks.map((m) => m.type.name).filter((n) => n !== 'fmtRev').sort()];
    };
    const open = (bytes) => { const a = E.importDocx(bytes); E.loadDoc(a.doc, a.meta, 'x'); return a; };
    let a = open(E.zip(files));
    const first = { lossy: a.meta.lossy, look: look(), revs: E.listRevisions().map((x) => [x.kind, x.author]) };
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    a = open(bytes);
    const again = { look: look(), revs: E.listRevisions().map((x) => [x.kind, x.author]) };
    E.run('rev.rejectAll');
    const rejected = { look: look(), left: E.listRevisions().length };
    open(bytes);
    E.run('rev.acceptAll');
    const accepted = { look: look(), left: E.listRevisions().length };
    // Неподдержанное (таблицы, разделы) не пропадает молча.
    files['word/document.xml'] = enc.encode(new TextDecoder().decode(files['word/document.xml']).replace('<w:sectPr>', '<w:sectPr><w:sectPrChange w:id="9" w:author="x"><w:sectPr/></w:sectPrChange>'));
    const lossy = E.importDocx(E.zip(files)).meta.lossy;
    return { first, again, rejected, accepted, lossy, xml: [/<w:rPrChange [^>]*w:author="Пётр"[^>]*><w:rPr><w:i\/><w:iCs\/><\/w:rPr><\/w:rPrChange><\/w:rPr>/.test(xml), /<w:pPrChange [^>]*><w:pPr><w:jc w:val="right"\/><\/w:pPr><\/w:pPrChange><\/w:pPr>/.test(xml)] };
  });
  const now = ['center', ['strong', 'textStyle']], revs = [['fmt', 'Пётр'], ['fmt', 'Пётр']];
  eq([r.first.lossy, r.first.look, r.first.revs], [[], now, revs], 'прочитаны');
  eq(r.xml, [true, true], 'записаны как в Word');
  eq([r.again.look, r.again.revs], [now, revs], 'круг');
  eq([r.rejected.look, r.rejected.left], [['right', ['em']], 0], 'отклонить — прежний вид');
  eq([r.accepted.look, r.accepted.left], [now, 0], 'принять — новый вид');
  ok(r.lossy.some((x) => /таблиц и разделов/.test(x)), `предупреждение: ${r.lossy}`);
  await p.context().close();
});

await test('сравнение: окно «Сравнить» с двумя файлами DOCX открывает новый документ, текущий не меняется', async () => {
  const p = await page();
  const files = await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const m = E.getMeta();
    const a = E.exportDocx(s.nodes.doc.create(null, [P('Договор поставки № 1'), P('Срок — десять дней.')]), m, 'a');
    const b = E.exportDocx(s.nodes.doc.create(null, [P('Договор поставки № 2'), P('Срок — пять дней.')]), m, 'b');
    return { a: [...a], b: [...b] };
  });
  await p.click('.ProseMirror');
  await p.keyboard.type('Мой текущий текст');
  await p.evaluate(() => window.ens.run('review.compare'));
  await p.waitForSelector('#dialog:not([hidden]) .compare-dialog, #dialog:not([hidden]).compare-dialog, .compare-dialog');
  await p.selectOption('select[data-compare="older"]', 'file');
  await p.setInputFiles('input[data-compare="older-file"]', { name: 'Договор v1.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(files.a) });
  await p.selectOption('select[data-compare="newer"]', 'file');
  await p.setInputFiles('input[data-compare="newer-file"]', { name: 'Договор v2.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(files.b) });
  await p.click('.compare-dialog button.primary');
  // Текущий документ изменён: программа спрашивает о сохранении — не сохраняем.
  const btn = await p.waitForSelector('#dialog:not([hidden]) button:has-text("Не сохранять")', { timeout: 3000 }).catch(() => null);
  if (btn) await btn.click();
  await p.waitForFunction(() => window.ens.listRevisions().length > 0);
  const r = await p.evaluate(() => ({ name: document.title, revs: window.ens.listRevisions().map((x) => [x.kind, window.ens.view.state.doc.textBetween(x.from, x.to)]) }));
  ok(r.name.includes('Сравнение — Договор v1 и Договор v2'), r.name);
  eq(r.revs, [['del', '1'], ['ins', '2'], ['del', 'десять'], ['ins', 'пять']], 'правки по словам');
  // Кнопки ленты: «Принять» на вкладке «Проверка».
  await p.click('#tabs button.tab:text-is("Проверка")');
  await p.click('button[data-command="rev.accept"]');
  eq(await p.evaluate(() => window.ens.listRevisions().length), 3, 'кнопка «Принять»');
  await p.context().close();
});
await test('демо-документ Word: две колонки раздела читаются, даже если w:cols в sectPr продублирован (действует последний)', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const cols = []; a.doc.forEach((n) => { if (n.type.name === 'section_break') cols.push(n.attrs.page.cols ?? 1); });
    return { cols, last: a.meta.page.cols ?? 1 };
  }, arr);
  ok(r.cols.includes(2), `раздел с двумя колонками есть: ${JSON.stringify(r)}`);
  eq(r.last, 1, 'последний раздел (w:cols num=1 после num=2) одноколоночный');
});

await test('таблица шире страницы выходит за край листа без обрезки и без полосы прокрутки', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const cell = (t) => s.nodes.table_cell.create({ colwidth: [500] }, s.nodes.paragraph.create(null, s.text(t)));
    const row = () => s.nodes.table_row.create(null, [cell('А'), cell('Б'), cell('В')]);
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.table.create(null, [row(), row()]), s.nodes.paragraph.create(null, s.text('после'))]), E.getMeta(), 'wide-table');
    return true;
  });
  await p.waitForTimeout(800);
  const g = await p.evaluate(() => {
    const w = document.querySelector('.ProseMirror .tableWrapper');
    const t = w.querySelector('table');
    const paper = document.querySelector('#papers > *').getBoundingClientRect();
    return { overflowX: getComputedStyle(w).overflowX, scrolls: w.scrollWidth > w.clientWidth && getComputedStyle(w).overflowX !== 'visible', tableRight: t.getBoundingClientRect().right, paperRight: paper.right };
  });
  eq(g.overflowX, 'visible', 'видимое переполнение у обёртки таблицы');
  ok(!g.scrolls, 'полосы прокрутки у таблицы нет');
  ok(g.tableRight > g.paperRight + 50, `таблица выходит за край листа: правый край ${Math.round(g.tableRight)}, лист ${Math.round(g.paperRight)}`);
});

await test('стили заголовков: оформление Заголовка 1–6 берётся из файла (Word), рисуется и пишется обратно; без стилей остаётся наше умолчание', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'demo'));
    const pick = (h) => h && Object.fromEntries(Object.entries(h).map(([k, v]) => [k, [v.size, v.bold, v.color, v.italic]]));
    E.loadDoc(a.doc, a.meta, 'demo');
    return { first: pick(a.meta.headingStyles), again: pick(b.meta.headingStyles) };
  }, arr);
  eq(r.first[1], [14, true, '#365F91', false], 'Заголовок 1: 14 pt, жирный, цвет 365F91');
  eq(r.first[2], [13, true, '#4F81BD', false], 'Заголовок 2');
  eq(r.first[5][1], false, 'Заголовок 5 не жирный (стиль Word без b)');
  eq(r.again, r.first, 'после круга docx стили те же');
  await p.waitForTimeout(800);
  const css = await p.evaluate(() => {
    const g = (sel) => { const e = [...document.querySelectorAll(`.ProseMirror ${sel}`)].find((q) => /Заголовок уровня/.test(q.textContent) || /Заголовки всех/.test(q.textContent)); if (!e) return null; const c = getComputedStyle(e); return { color: c.color, size: c.fontSize, weight: c.fontWeight }; };
    return { h1: g('h1'), h2: g('h2'), h6: g('h6') };
  });
  ok(css.h1 && css.h1.color === 'rgb(54, 95, 145)' && css.h1.weight === '700' && css.h1.size === '18.6667px', `заголовок 1 в вёрстке: ${JSON.stringify(css.h1)}`);
  ok(css.h2 && css.h2.color === 'rgb(79, 129, 189)', `заголовок 2 в вёрстке: ${JSON.stringify(css.h2)}`);
  ok(css.h6 && css.h6.weight === '400', `заголовок 5/6 не жирный в вёрстке: ${JSON.stringify(css.h6)}`);
  // без стилей: наше умолчание
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.loadDoc(s.nodes.doc.create(null, [s.nodes.heading.create({ level: 1 }, s.text('Свой заголовок'))]), { ...E.getMeta(), headingStyles: undefined }, 'own'); });
  await p.waitForTimeout(500);
  const own = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('.ProseMirror h1')); return { size: c.fontSize, weight: c.fontWeight }; });
  eq(own, { size: '24px', weight: '700' }, 'без стилей: 18 pt жирный');
});

await test('стили заголовков: цвет по ссылке на тему (w:themeColor с themeShade) считается из theme1.xml', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const color = await p.evaluate(async (arr) => {
    const E = window.ens;
    const { unzipSync, zipSync, strFromU8, strToU8 } = await import('/node_modules/fflate/esm/browser.js');
    const files = unzipSync(new Uint8Array(arr));
    let x = strFromU8(files['word/styles.xml']);
    x = x.replace(/(<w:style [^>]*w:styleId="Heading1".*?)<w:color w:val="365F91"[^>]*\/>/s, '$1<w:color w:themeColor="accent1" w:themeShade="BF"/>');
    files['word/styles.xml'] = strToU8(x);
    const a = E.importDocx(zipSync(files));
    return a.meta.headingStyles[1].color;
  }, arr);
  eq(color, '#3B618E', 'акцент 1 темы 4F81BD, затемнён на BF');
});

await test('заголовки 7–9: уровни не обрезаются до 6, рисуются по своим стилям и сохраняются в docx', async () => {
  const p = await page();
  const arr = fixture('demo-msoffice.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const lv = (doc) => { const out = []; doc.descendants((n) => { if (n.type.name === 'heading') out.push(n.attrs.level); }); return out; };
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'demo'));
    E.loadDoc(a.doc, a.meta, 'demo');
    return { first: lv(a.doc), again: lv(b.doc), hs9: !!a.meta.headingStyles[9] };
  }, arr);
  ok(Math.max(...r.first) === 9 && r.first.includes(7) && r.first.includes(8), `уровни: ${[...new Set(r.first)].sort().join(',')}`);
  eq(r.again, r.first, 'после круга docx уровни те же');
  ok(r.hs9, 'стиль Заголовка 9 прочитан');
  await p.waitForTimeout(800);
  const dom = await p.evaluate(() => [7, 8, 9].map((n) => { const e = document.querySelector(`.ProseMirror h6[data-lv="${n}"]`); return e ? getComputedStyle(e).color : null; }));
  ok(dom.every(Boolean), `h6[data-lv] 7, 8, 9 есть в разметке: ${JSON.stringify(dom)}`);
});

await test('окно «Шрифт…»: шрифт, размер, начертание, подчёркивание и эффекты применяются к выделению, неизменённое не трогается', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), s.text('жирный', [s.marks.strong.create()]), s.text(' конец')])]), E.getMeta(), 'fd');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1, 6)));
    E.run('format.fontDialog');
  });
  await p.waitForSelector('.fd-preview');
  await p.fill('input[aria-label="Шрифт"]', 'Arial');
  await p.fill('input[aria-label="Размер, pt"]', '18');
  await p.selectOption('select[aria-label="Начертание"]', 'em');
  await p.check('input[aria-label="Тень"]');
  await p.check('input[aria-label="Все прописные"]');
  await p.check('input[aria-label="Подчёркнутый"]');
  await p.fill('input[aria-label="Заливка текста"]', '#00ff00');
  ok(/uppercase/.test(await p.$eval('.fd-preview', (e) => e.getAttribute('style'))), 'образец показывает прописные');
  await p.click('.dlg-actions button.primary');
  await p.waitForSelector('.fd-preview', { state: 'detached' });
  const r = await p.evaluate(() => {
    const out = {};
    const n = window.ens.view.state.doc.firstChild.firstChild; // «Текст »: выделено 1..6, то есть «Текст»
    const names = n.marks.map((m) => m.type.name);
    const ts = n.marks.find((m) => m.type.name === 'textStyle');
    return { names, font: ts?.attrs.font, size: ts?.attrs.size, fx: ts?.attrs.fx };
  });
  ok(r.names.includes('em') && r.names.includes('underline'), `курсив и подчёркивание: ${JSON.stringify(r.names)}`);
  eq([r.font, r.size, r.fx], ['Arial', 18, 'caps shadow'], 'шрифт, размер и эффекты');
  eq(await p.evaluate(() => window.ens.view.state.doc.firstChild.firstChild.marks.find((m) => m.type.name === 'textStyle').attrs.bg), '#00ff00', 'заливка текста');
  // Невыделенное и неизменённое осталось: «жирный» без новых знаков
  const rest = await p.evaluate(() => { let r = null; window.ens.view.state.doc.firstChild.forEach((c) => { if (c.text === 'жирный') r = c.marks.map((m) => m.type.name); }); return r; });
  eq(rest, ['strong'], 'соседний текст не тронут');
  // Esc отменяет
  await p.evaluate(() => window.ens.run('format.fontDialog'));
  await p.waitForSelector('.fd-preview');
  await p.fill('input[aria-label="Размер, pt"]', '40');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.fd-preview', { state: 'detached' });
  eq(await p.evaluate(() => window.ens.view.state.doc.firstChild.firstChild.marks.find((m) => m.type.name === 'textStyle').attrs.size), 18, 'Esc ничего не меняет');
});

await test('лента: выпадающие окна группы «Шрифт» и абзаца стоят у своей кнопки (левый край совпадает, на кнопку не заезжают) при разных размерах окна', async () => {
  const p = await page();
  const openers = [
    ['шрифты', 'select[title="Шрифт"]', async (el) => el.dispatchEvent('mousedown'), '.fp-search'],
    ['цвет выделения', 'button[title="Цвет выделения: выбрать цвет"]', async (el) => el.dispatchEvent('mousedown'), '.palette:not([hidden])'],
    ['цвет текста', 'button[title="Цвет текста: выбрать цвет"]', async (el) => el.dispatchEvent('mousedown'), '.palette:not([hidden])'],
    ['регистр', '.ribbon [data-command="format.caseMenu"]', async (el) => el.click(), '.pop-menu'],
  ];
  const bad = [];
  for (const [w, h] of [[1280, 800], [1280, 520], [1000, 420], [760, 600]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(200);
    for (const [name, sel, open, popSel] of openers) {
      const el = p.locator(sel).first();
      const a = await el.evaluate((e) => { const q = (e.closest('.split') || e).getBoundingClientRect(); return { l: q.left, t: q.top, b: q.bottom }; });
      await open(el);
      await p.waitForTimeout(250);
      const r = await p.evaluate((s) => { const n = document.querySelector(s); const o = n && (n.closest('body > *') || n); const c = o?.getBoundingClientRect(); return c && { l: c.left, t: c.top, b: c.bottom, r: c.right }; }, popSel);
      if (!r) { bad.push(`${name} ${w}x${h}: не открылось`); } else {
        const leftOk = Math.abs(r.l - a.l) <= 1.5 || r.r >= w - 3 || r.l <= 5; // иначе только упор в край окна
        const overlap = r.t < a.b - 1 && r.b > a.t + 1;
        if (!leftOk) bad.push(`${name} ${w}x${h}: левый край ${r.l} вместо ${a.l}`);
        if (overlap) bad.push(`${name} ${w}x${h}: окно заезжает на кнопку (${r.t}..${r.b} против ${a.t}..${a.b})`);
        if (r.b > h + 1) bad.push(`${name} ${w}x${h}: выходит за низ окна (${r.b})`);
      }
      await p.keyboard.press('Escape');
      await p.mouse.click(5, h - 5);
    }
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  eq(bad, [], 'смещения меню');
});

await test('список Р7: номер того же шрифта и кегля, что текст пункта; номер в первой строке, остальные строки у поля (отступ первой строки), текст после табуляции; сохраняется в docx', async () => {
  const p = await page();
  const arr = fixture('red-os7/Шаблон-СЗ-Р7.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'r7'));
    const att = (doc) => { let o; doc.descendants((n) => { if (!o && n.type.name === 'list_item') o = n.firstChild.attrs; }); return [o.first, o.indent, (o.tabs || []).map((t) => t.p)]; };
    E.loadDoc(a.doc, a.meta, 'r7');
    return { first: att(a.doc), again: att(b.doc) };
  }, arr);
  eq(r.first, [35.45, null, [56.7]], 'отступ первой строки и табуляция пункта прочитаны');
  eq(r.again, r.first, 'после круга docx те же');
  await p.waitForTimeout(800);
  const m = await p.evaluate(() => {
    const li = document.querySelector('.ProseMirror li.numbered.num-inline');
    if (!li) return null;
    const n = li.querySelector('.num'), para = li.querySelector('p');
    const cn = getComputedStyle(n), cp = getComputedStyle(li.querySelector('p span') || para);
    const rects = [...para.getClientRects()];
    const pr = para.getBoundingClientRect();
    const range = document.createRange(); range.selectNodeContents(para);
    const lines = [...new Set([...range.getClientRects()].map((q) => Math.round(q.top)))];
    return { numFont: cn.fontFamily, textFont: cp.fontFamily, numSize: cn.fontSize, textSize: cp.fontSize, dx: Math.round((n.getBoundingClientRect().left - pr.left) / (96 / 72) * 100) / 100, gap: Math.round(n.getBoundingClientRect().width / (96 / 72) * 100) / 100, lines: lines.length };
  });
  ok(m, 'пункт в модели Word найден');
  eq(m.numFont, m.textFont, `шрифт номера как у текста: ${JSON.stringify(m)}`);
  eq(m.numSize, m.textSize, 'кегль номера как у текста');
  ok(Math.abs(m.dx - 35.45) < 0.6, `номер на отступе первой строки: ${m.dx}`);
  ok(Math.abs(m.gap - 21.25) < 0.6, `текст после табуляции (поз. 56,7 pt): ${m.gap}`);
});

await test('дёрганье: после щелчка и ввода текст не смещается (абзац стоит на месте с точностью 1 px, прокрутка не меняется) на образцах Р7 и Word', async () => {
  const p = await page();
  const bad = [];
  for (const file of ['red-os7/Шаблон-СЗ-Р7.docx', 'demo-msoffice.docx']) {
    const arr = fixture(file);
    await p.evaluate((arr) => { const E = window.ens; const a = E.importDocx(new Uint8Array(arr)); E.loadDoc(a.doc, a.meta, 'jit'); }, arr);
    await p.waitForTimeout(1500);
    const pts = await p.evaluate(() => [...document.querySelectorAll('.ProseMirror p')].filter((q) => { const r = q.getBoundingClientRect(); return r.top > 150 && r.bottom < 760 && q.textContent.length > 15; }).slice(0, 4).map((q) => { const r = q.getBoundingClientRect(); return [r.left + 50, r.top + r.height / 2]; }));
    for (const [x, y] of pts) {
      await p.evaluate(() => {
        const desk = document.querySelector('.desk');
        window.__jit = { scroll: new Set([desk.scrollTop]), tops: [], on: true };
        const tick = () => { if (!window.__jit.on) return; window.__jit.scroll.add(Math.round(desk.scrollTop)); const sel = getSelection(); const n = sel && sel.anchorNode; const e = n && (n.nodeType === 1 ? n : n.parentElement); const q = e && e.closest('p'); if (q) window.__jit.tops.push(q.getBoundingClientRect().top); requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      await p.mouse.click(x, y);
      await p.waitForTimeout(400);
      await p.keyboard.type('ab', { delay: 80 });
      await p.waitForTimeout(500);
      const r = await p.evaluate(() => { window.__jit.on = false; const t = window.__jit.tops; return { scrolls: window.__jit.scroll.size, spread: t.length ? Math.max(...t.slice(Math.floor(t.length / 4))) - Math.min(...t.slice(Math.floor(t.length / 4))) : 0 }; });
      if (r.scrolls > 1 || r.spread > 1) bad.push(`${file} (${Math.round(x)},${Math.round(y)}): прокруток ${r.scrolls}, сдвиг абзаца ${r.spread.toFixed(1)} px`);
      await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace');
    }
  }
  eq(bad, [], 'смещения текста');
});

await test('Договор пример (Р7): заголовки «1. ПРЕДМЕТ ДОГОВОРА», «2. СУММА…» пронумерованы 1, 2 и центрируются вместе с номером', async () => {
  const p = await page();
  const arr = fixture('red-os7/Договор пример.docx');
  await p.evaluate((arr) => { const E = window.ens; const a = E.importDocx(new Uint8Array(arr)); E.loadDoc(a.doc, a.meta, 'dog'); }, arr);
  await p.waitForTimeout(1500);
  const m = await p.evaluate(() => [...document.querySelectorAll('.ProseMirror li.numbered')].map((li) => {
    const n = li.querySelector('.num'), pr = li.querySelector('p');
    const range = document.createRange(); range.selectNodeContents(pr);
    const tr = [...range.getClientRects()].filter((q) => q.width > 0);
    const left = Math.min(...tr.map((q) => q.left)), right = Math.max(...tr.map((q) => q.right));
    const pc = pr.getBoundingClientRect();
    return { label: n.textContent, mid: Math.round((left + right) / 2 - (pc.left + pc.right) / 2), numLeft: Math.round(n.getBoundingClientRect().left - left) };
  }));
  eq(m.map((x) => x.label).slice(0, 2), ['1.', '2.'], 'первые два заголовка: 1 и 2');
  ok(m.slice(0, 2).every((x) => Math.abs(x.mid) <= 3 && x.numLeft === 0), `центр вместе с номером: ${JSON.stringify(m.slice(0, 2))}`);
});

await test('«Что нового»: карточка при первом запуске версии со списком из заметок, один раз, «Показать снова» и настройка', async () => {
  const p = await page();
  const notes = '**Исправлено**\n- **Номера в договорах.** Каждый заголовок продолжает счёт, а не начинается с 1. Подробности для разработчика: `numbering.ts` (#363).\n- **Дёрганье.** Текст не качается.\n\n**Что проверено:** тесты, ничего лишнего.\n- Технический пункт, которого нет в списке.\n';
  const r = await p.evaluate(async (notes) => {
    const W = window.ens.whatsNew;
    const cfg = { app: 'test', title: 'ENS-Тест', version: '9.9.9', notes: { '/docs/releases/test-v9.9.9.md': notes } };
    const items = W.parseNotes(notes);
    localStorage.removeItem('ens-table.settings');
    const first = W.showWhatsNew(cfg);
    const text = document.querySelector('.whats-new')?.textContent ?? '';
    W.closeWhatsNew();
    const again = W.showWhatsNew(cfg);
    const forced = W.showWhatsNew(cfg, true);
    return { items, first, text, again, forced, shown: !!document.querySelector('.whats-new') };
  }, notes);
  eq(r.items.map((x) => x.title), ['Номера в договорах', 'Дёрганье'], 'в список попали только пункты разделов изменений');
  ok(!/numbering|#363|`/.test(r.items[0].text), `без технических деталей: ${r.items[0].text}`);
  ok(r.first && /Что нового в ENS-Тест 9\.9\.9/.test(r.text), 'карточка показана при первом запуске версии');
  ok(!r.again, 'второй раз эту версию не показываем');
  ok(r.forced && r.shown, '«Показать снова» показывает всегда');
  await p.evaluate(() => { window.ens.whatsNew.closeWhatsNew(); });
});

await test('формат по образцу: один щелчок = один раз, двойной закрепляет до Esc; переносит символы и абзац, текст не меняется', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const sty = s.marks.textStyle.create({ font: 'Arial', size: 18, color: '#cc0000' });
    const src = s.nodes.paragraph.create({ align: 'center', before: 6 }, [s.text('Образец', [s.marks.strong.create(), s.marks.em.create(), sty])]);
    const t1 = s.nodes.paragraph.create(null, s.text('Первый абзац'));
    const t2 = s.nodes.paragraph.create(null, s.text('Второй абзац'));
    const t3 = s.nodes.paragraph.create(null, s.text('Третий абзац'));
    E.loadDoc(s.nodes.doc.create(null, [src, t1, t2, t3]), E.getMeta(), 'fp');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 3, 3)));
  });
  const info = (n) => p.evaluate((n) => { const d = window.ens.view.state.doc; const para = d.child(n); const m = para.firstChild.marks.map((x) => x.type.name).sort(); const ts = para.firstChild.marks.find((x) => x.type.name === 'textStyle'); return { align: para.attrs.align, marks: m, size: ts?.attrs.size, text: para.textContent }; }, n);
  // один раз
  await p.evaluate(() => window.ens.run('format.painter'));
  ok(await p.evaluate(() => document.body.classList.contains('painter-on')), 'режим кисти включён');
  await p.evaluate(() => { const E = window.ens, d = E.view.state.doc; const pos = d.child(0).nodeSize; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(d, pos + 1, pos + 1 + d.child(1).content.size))); });
  await p.evaluate(() => document.querySelector('.ProseMirror').dispatchEvent(new MouseEvent('mouseup', { bubbles: true })));
  await p.waitForTimeout(100);
  const a = await info(1);
  eq([a.align, a.marks, a.size, a.text], ['center', ['em', 'strong', 'textStyle'], 18, 'Первый абзац'], 'образец перенесён на абзац 1, текст прежний');
  ok(!(await p.evaluate(() => document.body.classList.contains('painter-on'))), 'после одного применения режим выключен');
  // закрепить: два нажатия подряд
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 3, 3))); E.run('format.painter'); E.run('format.painter'); });
  for (const n of [2, 3]) {
    await p.evaluate((n) => { const E = window.ens, d = E.view.state.doc; let pos = 0; for (let i = 0; i < n; i++) pos += d.child(i).nodeSize; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(d, pos + 1, pos + 1 + d.child(n).content.size))); document.querySelector('.ProseMirror').dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); }, n);
    await p.waitForTimeout(100);
  }
  const b = [await info(2), await info(3)];
  eq(b.map((x) => [x.align, x.marks.join(), x.size]), [['center', 'em,strong,textStyle', 18], ['center', 'em,strong,textStyle', 18]], 'закреплённый режим применён к двум абзацам');
  ok(await p.evaluate(() => document.body.classList.contains('painter-on')), 'режим остался включён');
  await p.keyboard.press('Escape');
  ok(!(await p.evaluate(() => document.body.classList.contains('painter-on'))), 'Esc выключает кисть');
  await p.evaluate(() => window.ens.view.dispatch(window.ens.view.state.tr.setSelection(window.ens.pm.TextSelection.create(window.ens.view.state.doc, 2, 4))));
});

await test('палитра «Другие цвета…»: окно выбора цвета ставится у кнопки, а не в углу окна (скрытое поле цвета у ленты)', async () => {
  const p = await page();
  for (const [w, h, dpr] of [[1280, 720, 1.1], [1000, 600, 1.25]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    const a = await p.$eval('button[title="Цвет текста: выбрать цвет"]', (e) => { const r = e.closest('.split').getBoundingClientRect(); return { l: r.left, b: r.bottom }; });
    await p.evaluate(() => { window.__col = null; HTMLInputElement.prototype.click = function () { if (this.type === 'color') { const r = this.getBoundingClientRect(); window.__col = { l: r.left, t: r.top }; } }; });
    await p.locator('button[title="Цвет текста: выбрать цвет"]').dispatchEvent('mousedown');
    await p.waitForSelector('.palette:not([hidden])');
    await p.click('.palette .palette-none:has-text("Другие цвета")');
    const c = await p.evaluate(() => window.__col);
    ok(c && Math.abs(c.l - Math.round(a.l)) <= 1.5 && Math.abs(c.t - Math.round(a.b)) <= 1.5, `${w}x${h}: поле цвета у кнопки (${JSON.stringify(c)} против ${Math.round(a.l)},${Math.round(a.b)})`);
  }
  await p.setViewportSize({ width: 1280, height: 800 });
});

await test('«Главная» по ADR-040: «Вставить» со стрелкой и три кнопки; «Шрифт» в три ряда, раскладка зависит от ширины окна', async () => {
  const p = await page();
  const rows = () => p.$eval('#ribbon .items:has(> [data-command="format.fontName"])', (box) => {
    const out = new Map();
    for (const e of box.children) {
      const r = e.getBoundingClientRect();
      if (!r.width) continue;
      const k = Math.round((r.top + r.height / 2) / 20);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push([r.left, e.dataset.command || e.querySelector('button')?.title.split(':')[0]]);
    }
    return [...out.keys()].sort((a, b) => a - b).map((k) => out.get(k).sort((a, b) => a[0] - b[0]).map((x) => x[1]));
  });
  const colors = ['Цвет выделения', 'Цвет текста', 'format.clear', 'format.caseMenu', 'format.fontDialog'];
  for (const [w, want] of [[1280, [['format.fontName', 'format.fontSize'], ['format.bold', 'format.italic', 'format.underline', 'format.strike', 'format.sizeUp', 'format.sizeDown'], colors]],
    [1600, [['format.fontName', 'format.fontSize', 'format.sizeUp', 'format.sizeDown'], ['format.bold', 'format.italic', 'format.underline', 'format.strike', 'format.subscript', 'format.superscript'], colors]]]) {
    await p.setViewportSize({ width: w, height: 800 });
    await p.waitForTimeout(300);
    eq(await rows(), want, `ряды «Шрифта» при ширине ${w}`);
    const g = await p.evaluate(() => { const box = (e) => e.getBoundingClientRect(); const paste = box(document.querySelector('#ribbon .large-split')); const three = ['clipboard.cut', 'clipboard.copy', 'format.painter'].map((c) => box(document.querySelector(`#ribbon [data-command="${c}"]`))); return { top: Math.round(paste.top - three[0].top), bottom: Math.round(paste.bottom - three[2].bottom), column: new Set(three.map((r) => Math.round(r.left))).size }; });
    ok(g.column === 1 && Math.abs(g.top) <= 2 && Math.abs(g.bottom) <= 2, `«Вставить» по высоте равна столбику из трёх кнопок: ${JSON.stringify(g)}`);
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForTimeout(300);
  await p.click('#ribbon .large-split .split-arrow');
  eq(await p.$$eval('.paste-menu button span', (e) => e.map((x) => x.textContent)), ['Вставить', 'Специальная вставка…'], 'меню под стрелкой');
  await p.keyboard.press('Escape');
});

await test('лента: в узком окне полоса прокрутки не закрывает названия групп (все вкладки); «Строки и столбцы» компактно', async () => {
  const p = await page();
  await p.setViewportSize({ width: 800, height: 700 });
  await p.evaluate(() => { const E = window.ens, s = E.schema; const cell = () => s.nodes.table_cell.create(null, s.nodes.paragraph.create(null, s.text('a'))); E.loadDoc(s.nodes.doc.create(null, [s.nodes.table.create(null, [s.nodes.table_row.create(null, [cell(), cell()])])]), E.getMeta(), 't'); E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 4))); E.view.focus(); });
  await p.waitForTimeout(400);
  const bad = [];
  for (const tab of await p.$$eval('#tabs .tab:not(.file)', (e) => e.filter((x) => x.getBoundingClientRect().width > 0).map((x) => x.textContent))) {
    await p.click(`#tabs .tab:text-is("${tab}")`);
    await p.waitForTimeout(150);
    // Названия прижаты к низу группы: в настоящем браузере полоса (8 px) уменьшает высоту, поэтому кнопки и название должны помещаться без неё.
    const r = await p.evaluate(() => { const rb = document.getElementById('ribbon'); const cs = getComputedStyle(rb); const need = Math.max(...[...rb.querySelectorAll('.group')].filter((g) => g.offsetParent).map((g) => (() => { const it = g.querySelector('.items'); if (!it) return 0; const t = it.getBoundingClientRect().top; return Math.max(0, ...[...it.children].map((c) => c.getBoundingClientRect().bottom - t)); })() + (g.querySelector('.group-name')?.offsetHeight ?? 0))); return { need, room: rb.offsetHeight - parseFloat(cs.borderTopWidth) * 2 - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 8 }; });
    if (r.need > r.room + 0.5) bad.push(`${tab}: кнопкам и названию нужно ${r.need} px, свободно ${r.room}`);
  }
  eq(bad, [], 'названия не под полосой прокрутки');
  await p.click('#tabs .tab:text-is("Таблица")');
  const g = await p.evaluate(() => [...document.querySelectorAll('#ribbon .group')].filter((x) => x.querySelector('.group-name')?.textContent === 'Строки и столбцы').map((x) => ({ w: Math.round(x.getBoundingClientRect().width), rows: new Set([...x.querySelectorAll('.btn')].map((b) => Math.round(b.getBoundingClientRect().top))).size }))[0]);
  ok(g && g.rows === 3 && g.w < 340, `компактно в два столбика: ${JSON.stringify(g)}`);
  await p.context().close();
});

await test('doc: плавающая картинка с обтеканием (PlcfSpa и хранилище фигур) читается с размером и смещением; круг docx; строки над ней во всю ширину', async () => {
  const p = await page();
  const arr = fixture('doc/textbox-pic.doc');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const o = E.openAny(new Uint8Array(arr), 'x.doc');
    const imgs = (d) => { const out = []; d.descendants((n) => { if (n.type.name === 'image') { const f = n.attrs.float; out.push([n.attrs.width, n.attrs.height, f && f.mode, f && f.side, f && f.hOff, f && f.vOff]); } }); return out; };
    const back = E.importDocx(E.exportDocx(o.doc, o.meta, 'r'));
    E.loadDoc(o.doc, o.meta, 'doc');
    return { a: imgs(o.doc), b: imgs(back.doc) };
  }, arr);
  eq(r.a, [[113, 38, 'wrap', 'left', 38, 38]], 'картинка прочитана: размер 3×1 см, смещение 1 см');
  eq(r.b, r.a, 'после круга docx то же');
  await p.waitForTimeout(600);
  const css = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('.ProseMirror img.fl-wrap')); return [c.cssFloat, c.marginTop, c.shapeOutside]; });
  eq(css, ['left', '38px', 'inset(38px 0px 0px)'], 'картинка опущена на смещение, строки выше не обтекают');
});

await test('макрос Word: образец MergeWordDocuments (эталон из Word): «Начало документа.», содержимое файла, «Конец документа.», разрыв страницы, файлы по очереди; открытый документ не меняется', async () => {
  const p = await page();
  const code = readFileSync(join(root, 'tests/VBA/MergeWordDocuments_v.2.1_.bas'));
  const r = await p.evaluate(async (bytes) => {
    const E = window.ens, s = E.schema;
    const text = new TextDecoder('windows-1251').decode(new Uint8Array(bytes));
    const make = (lines) => s.nodes.doc.create(null, lines.map((t) => s.nodes.paragraph.create(null, s.text(t))));
    const files = { 'a.docx': ['Первый файл, строка 1.', 'Первый файл, строка 2.'], 'b.docx': ['Второй файл.'] };
    const data = Object.fromEntries(Object.entries(files).map(([n, l]) => [n, E.exportDocx(make(l), E.getMeta(), n)]));
    const msgs = [];
    const current = make(['Открытый документ.']);
    const res = await E.runMacro(text, 'MergeWordDocuments', current, {
      openBytes: (b) => E.importDocx(b).doc,
      msgbox: async (t) => { msgs.push(t); return 1; },
      pickFolder: async () => '/docs',
      list: async (path) => (path === '/docs' ? Object.keys(data).map((n) => ({ name: n, dir: false, size: 1, modified_ms: 0 })) : null),
      read: async (path) => data[path.replace('/docs\\', '').replace('/docs/', '')] ?? null,
    });
    const lines = [];
    res.active.tr.doc.forEach((n) => lines.push([n.textContent, !!n.attrs.pageBreakBefore]));
    return { lines, msgs, isNew: res.active.isNew, docs: res.docs.length, old: res.docs[0].tr.steps.length };
  }, [...code]);
  eq(r.lines, [['Начало документа.', false], ['Первый файл, строка 1.', false], ['Первый файл, строка 2.', false], ['Конец документа.', false],
    ['Начало документа.', true], ['Второй файл.', false], ['Конец документа.', false], ['', true]], 'порядок строк и разрывов как в Word');
  eq(r.msgs, ['Объединение завершено!'], 'сообщение макроса');
  eq([r.isNew, r.docs, r.old], [true, 2, 0], 'результат в новом документе, открытый не тронут');
});

await test('макрос Word: весь образец AllExecute (поиск, замена, ^p, ^m, подстановочные знаки, Selection) даёт то, что делает код', async () => {
  const p = await page();
  const code = readFileSync(join(root, 'tests/VBA/MergeWordDocuments_v.2.1_.bas'));
  const r = await p.evaluate(async (bytes) => {
    const E = window.ens, s = E.schema;
    const text = new TextDecoder('windows-1251').decode(new Uint8Array(bytes));
    const make = (lines) => s.nodes.doc.create(null, lines.map((t) => s.nodes.paragraph.create(null, t ? s.text(t) : null)));
    const files = { 'a.docx': ['Шапка акта', 'В результате осмотра установлено:', 'Обнаружены   двойные пробелы.', 'В результате осмотра выявлено следующее:', 'трещина_в стене.', 'Выводы комиссии:', 'заменить.', 'Приложения:', 'фото 1'],
      'b.docx': ['Второй акт', 'В результате осмотра установлено:', '  Нарушений нет.', 'Члены инвентаризационной комиссии', 'Иванов'] };
    const data = Object.fromEntries(Object.entries(files).map(([n, l]) => [n, E.exportDocx(make(l), E.getMeta(), n)]));
    const msgs = [];
    const res = await E.runMacro(text, 'AllExecute', make(['Открытый.']), { openBytes: (b) => E.importDocx(b).doc, msgbox: async (t) => { msgs.push(t); return 1; }, pickFolder: async () => '/docs',
      list: async () => Object.keys(data).map((n) => ({ name: n, dir: false, size: 1, modified_ms: 0 })), read: async (path) => data[path.split(/[\\/]/).pop()] ?? null });
    const lines = [];
    res.active.tr.doc.forEach((n) => lines.push(n.textContent));
    return { lines, msgs: msgs.length, last: msgs[msgs.length - 1], old: res.docs[0].tr.steps.length };
  }, [...code]);
  eq(r.lines, [' Обнаружены двойные пробелы.В результате осмотра выявлено следующее:', 'трещина в стене. ', 'Выводы комиссии:', 'заменить. Нарушений нет. '], 'текст после всего макроса');
  eq([r.msgs, r.last, r.old], [10, 'Готово! Последние правки внесены.', 0], 'сообщения, открытый документ не тронут');
});

await test('макрос Word: поиск — подстановочные знаки, ^p, ^13 и {1;}, регистр, группы \\1; отмена выбора папки запоминается', async () => {
  const p = await page();
  const r = await p.evaluate(async () => {
    const E = window.ens, s = E.schema;
    const make = (lines) => s.nodes.doc.create(null, lines.map((t) => s.nodes.paragraph.create(null, t ? s.text(t) : null)));
    const host = { openBytes: () => make(['x']), msgbox: async () => 1, pickFolder: async () => '', list: async () => [], read: async () => null };
    const run = async (body, lines) => {
      const res = await E.runMacro(`Sub T()\n${body}\nEnd Sub`, 'T', make(lines), host);
      const out = []; res.active.tr.doc.forEach((n) => out.push(n.textContent)); return { out, cancelled: res.cancelled };
    };
    const rep = (find, to, wild) => `With ActiveDocument.Content.Find\n.Text = "${find}"\n.Replacement.Text = "${to}"\n.MatchWildcards = ${wild}\n.Execute Replace:=wdReplaceAll\nEnd With`;
    return {
      group: await run(rep('([0-9]{2}).([0-9]{2}).([0-9]{4})', '\\3-\\2-\\1', 'True'), ['Дата 23.12.2026 и 01.02.2027']),
      lead: await run(rep('(^13)([ ]{1;})', '\\1', 'True'), ['первая', '   вторая']),
      caseless: await run(rep('АКТ', 'лист', 'False'), ['акт Акт АКТ']),
      marks: await run(rep('^p', ' | ', 'False'), ['а', 'б', 'в']),
      cancel: await run('With Application.FileDialog(msoFileDialogFolderPicker)\nIf .Show <> -1 Then Exit Sub\nEnd With', ['не трогать']),
    };
  });
  eq(r.group.out, ['Дата 2026-12-23 и 2027-02-01'], 'группы и подстановка');
  eq(r.lead.out, ['первая', 'вторая'], 'пробелы в начале абзаца');
  eq(r.caseless.out, ['лист лист лист'], 'без учёта регистра');
  eq(r.marks.out, ['а | б | в'], '^p объединяет абзацы, последний знак остаётся');
  eq([r.cancel.cancelled, r.cancel.out], [true, ['не трогать']], 'отмена выбора папки');
});

await test('макросы .docm: открывается новым документом, сам ничего не запускает, выполняется после «Включить содержимое», останавливается', async () => {
  const p = await page();
  const msgs = [];
  const r = await p.evaluate((a) => window.ens.openBytes(new Uint8Array(a), 'macros.docm', '/home/u/macros.docm'), fixture('macros.docm'));
  eq([r.converted, r.notes], [false, []], '.docm открыт как есть: макросы сохраняются вместе с файлом');
  await p.waitForSelector('#macro-bar:not([hidden])');
  eq(await p.$('#dialog:not([hidden])'), null, 'AutoOpen не запускался');
  await p.evaluate(() => window.ens.run('tools.macros'));
  eq(await p.$$eval('select[aria-label="Макросы документа"] option', (o) => o.map((x) => x.value)), ['Module1.Hello', 'Module1.AutoOpen', 'Module1.Forever'], 'список');
  ok(await p.isDisabled('#dialog button:text-is("Выполнить")'), 'без разрешения не выполняется');
  await p.click('#dialog button:text-is("Включить содержимое")');
  ok(await p.isHidden('#macro-bar'), 'полоса убрана');
  await p.click('#dialog button:text-is("Выполнить")');
  await p.click('#dialog button:text-is("Выполнить")');
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('Привет из макроса'));
  await p.evaluate(() => window.ens.run('tools.macros'));
  await p.selectOption('select[aria-label="Макросы документа"]', 'Module1.Forever');
  await p.click('#dialog button:text-is("Выполнить")');
  await p.click('#dialog button:text-is("Выполнить")');
  await p.click('.macro-running button', { timeout: 10000 });
  await p.waitForSelector('#dialog:has-text("Макрос остановлен")');
  // Другой документ: макросы и разрешение забыты; уровень «отключить все» — без полосы и без запуска.
  await p.evaluate(() => localStorage.setItem('ens-text.macroSecurity', JSON.stringify({ level: 'disableAll', trustedLocations: [] })));
  await p.evaluate((a) => window.ens.openBytes(new Uint8Array(a), 'macros.docm'), fixture('macros.docm'));
  ok(await p.isHidden('#macro-bar'), 'без уведомления');
  await p.click('#dialog button:text-is("Понятно")');
  await p.evaluate(() => window.ens.run('tools.macros'));
  ok(await p.isDisabled('#dialog button:text-is("Выполнить")'), 'отключено параметрами');
});

await test('макросы: круг .docm дважды — проект VBA байт в байт; в .docx не пишется; шаблон и обезличивание', async () => {
  const p = await page();
  const r = await p.evaluate(([docm, bin]) => {
    const E = window.ens, files = E.unzip(new Uint8Array(docm)), dec = new TextDecoder(), enc = new TextEncoder();
    const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    // Настоящий проект со связями: vbaData и чужой путь, который переносить нельзя.
    files['word/vbaProject.bin'] = new Uint8Array(bin);
    files['word/vbaData.xml'] = enc.encode('<wne:vbaSuppData xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml"/>');
    files['word/_rels/vbaProject.bin.rels'] = enc.encode('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2006/relationships/wordVbaData" Target="vbaData.xml"/><Relationship Id="rId2" Type="x" Target="../evil.xml"/></Relationships>');
    let bytes = E.zip(files);
    const rounds = [];
    for (let i = 0; i < 2; i++) {
      const o = E.openAny(bytes, 'a.docm');
      bytes = E.exportDocx(o.doc, o.meta, 'a', '', true);
      const out = E.unzip(bytes);
      rounds.push({
        converted: o.converted, modules: (o.macros ?? []).length,
        same: same(out['word/vbaProject.bin'], files['word/vbaProject.bin']) && same(out['word/vbaData.xml'], files['word/vbaData.xml']),
        type: /document\.macroEnabled\.main\+xml/.test(dec.decode(out['[Content_Types].xml'])),
        rel: /relationships\/vbaProject" Target="vbaProject\.bin"/.test(dec.decode(out['word/_rels/document.xml.rels'])),
        evil: Object.keys(out).some((n) => n.includes('evil')),
      });
    }
    const o = E.openAny(bytes, 'a.docm');
    const plain = E.unzip(E.exportDocx(o.doc, o.meta, 'a'));
    const tpl = E.openAny(bytes, 'a.dotm');
    const ribbon = E.unzip(bytes);
    ribbon['customUI/customUI.xml'] = enc.encode('<customUI/>');
    return {
      rounds,
      docx: [Object.keys(plain).filter((n) => /vba/i.test(n)), /macroEnabled/.test(dec.decode(plain['[Content_Types].xml']))],
      tpl: [tpl.converted, !!tpl.meta.macros],
      lossy: E.openAny(E.zip(ribbon), 'a.docm').meta.lossy,
    };
  }, [fixture('macros.docm'), [...readFileSync(join(root, '../../tools/test-files/vbaProject.bin'))]]);
  for (const x of r.rounds) eq([x.converted, x.modules > 0, x.same, x.type, x.rel, x.evil], [false, true, true, true, true, false], 'круг .docm');
  eq(r.docx, [[], false], 'в .docx макросов нет');
  eq(r.tpl, [true, true], 'шаблон — новый документ, макросы при нём');
  ok(r.lossy.some((x) => /кнопки ленты/.test(x)), 'своя лента: поверх не пишем');
});

await test('макросы: «Сохранить» у открытого .docm пишет .docm; «Сохранить как .docx» предупреждает; восстановление макросы не теряет', async () => {
  const p = await page();
  await p.evaluate((a) => window.ens.openBytes(new Uint8Array(a), 'report.docm'), fixture('macros.docm'));
  await p.evaluate(() => window.ens.run('file.saveAs'));
  eq(await p.$$eval('#dialog select[aria-label="Формат файла"] option', (o) => o.map((x) => x.value).slice(0, 2)), ['docm', 'docx'], 'docm предлагается первым');
  await p.selectOption('#dialog select[aria-label="Формат файла"]', 'docx');
  ok((await p.textContent('#dialog .export-losses')).includes('макросы VBA'), 'предупреждение');
  await p.selectOption('#dialog select[aria-label="Формат файла"]', 'docm');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#dialog button:text-is("Сохранить")')]);
  ok(d.suggestedFilename().endsWith('.docm'), d.suggestedFilename());
  const saved = [...readFileSync(await d.path())];
  const names = await p.evaluate((a) => Object.keys(window.ens.unzip(new Uint8Array(a))), saved);
  ok(names.includes('word/vbaProject.bin'), 'проект в сохранённом файле');
  // Снимок восстановления — это JSON документа и meta: макросы переживают его.
  const back = await p.evaluate(() => JSON.parse(JSON.stringify(window.ens.getMeta())).macros.parts.map((x) => x.name));
  eq(back, ['vbaProject.bin'], 'части в meta');
});

await test('отладка макроса по шагам: текущая строка, переменные, текст на шаге, точка останова, «Остановить» не меняет документ', async () => {
  const p = await page();
  const code = `Sub Steps()\n    Dim n As Long\n    n = 5\n    ActiveDocument.Content.InsertAfter "первый"\n    n = n + 1\n    ActiveDocument.Content.InsertAfter "второй"\nEnd Sub\n`;
  await p.evaluate((code) => localStorage.setItem('ens-text.macro-module', JSON.stringify({ name: 'Шаги.bas', code })), code);
  const text = () => p.evaluate(() => window.ens.view.state.doc.textContent);
  const start = async () => {
    await p.evaluate(() => window.ens.run('tools.macros'));
    await p.click('#dialog button:text-is("Отладка")');
    await p.click('#dialog button:text-is("Выполнить")');
  };
  const current = () => p.textContent('.macro-debug-code li.current code');
  await start();
  await p.waitForSelector('.macro-debug');
  ok(/n = 5/.test(await current()), `первая остановка, Dim пропущен: ${await current()}`);
  await p.keyboard.press('F8');
  await p.waitForFunction(() => /первый/.test(document.querySelector('.macro-debug-code li.current code')?.textContent ?? ''));
  ok((await p.textContent('.macro-debug-vars')).includes('5'), 'переменная видна');
  await p.keyboard.press('F8');
  await p.waitForFunction(() => /n = n \+ 1/.test(document.querySelector('.macro-debug-code li.current code')?.textContent ?? ''));
  ok((await p.textContent('.macro-debug-note')).includes('первый'), 'текст на шаге');
  eq(await text(), '', 'сам документ до конца макроса не меняется');
  await p.click('[data-debug="stop"]');
  await p.click('#dialog button:text-is("Понятно")');
  eq(await text(), '', '«Остановить» — документ без изменений');
  // Точка останова: ставим во время отладки и продолжаем до неё.
  await start();
  await p.locator('.macro-debug-code li', { hasText: 'второй' }).locator('.macro-debug-mark').click();
  await p.click('[data-debug="continue"]');
  await p.waitForFunction(() => /второй/.test(document.querySelector('.macro-debug-code li.current code')?.textContent ?? ''));
  await p.keyboard.press('F5');
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('второй'));
  ok(await p.locator('.macro-debug').count() === 0, 'панель закрыта');
  await p.context().close();
});

await test('макросы: настоящий vbaProject.bin читается, повреждённый не выдумывает модулей; шаблон .dotm открывается новым документом', async () => {
  const p = await page();
  const bin = [...readFileSync(join(root, '../../tools/test-files/vbaProject.bin'))];
  const r = await p.evaluate(([bin, docm]) => {
    const E = window.ens, files = E.unzip(new Uint8Array(docm));
    const open = (b, name) => { files['word/vbaProject.bin'] = new Uint8Array(b); const x = E.openAny(E.zip(files), name); return { names: (x.macros ?? []).map((m) => m.name), converted: x.converted, notes: x.notes.join(' ') }; };
    return { good: open(bin, 'a.dotm'), bad: open(bin.slice(0, 700), 'a.docx') };
  }, [bin, fixture('macros.docm')]);
  ok(r.good.names.includes('Module1') && r.good.converted, `модули: ${r.good.names}`);
  ok(r.bad.converted && r.bad.names.length === 0 && /Прочитать макросы не удалось/.test(r.bad.notes), `повреждённый: ${r.bad.notes}`);
});

await test('окно «Макросы»: модуль .bas, подтверждение, выбор папки, сообщение, результат в новом документе; без подтверждения не запускается', async () => {
  const p = await page();
  const dir = join(mkdtempSync(join(tmpdir(), 'ens-macro-')), 'acts');
  mkdirSync(dir);
  const files = await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const make = (t) => s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text(t))]);
    return { 'b.docx': [...E.exportDocx(make('Второй файл.'), E.getMeta(), 'b')], 'a.docx': [...E.exportDocx(make('Первый файл.'), E.getMeta(), 'a')] };
  });
  for (const [n, b] of Object.entries(files)) writeFileSync(join(dir, n), Buffer.from(b));
  const openDialog = () => p.evaluate(() => window.ens.run('tools.macros'));
  await openDialog();
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('.modal button:has-text("Открыть модуль")')]);
  await chooser.setFiles(join(root, 'tests/VBA/MergeWordDocuments_v.2.1_.bas'));
  await p.waitForSelector('.macro-list');
  ok((await p.$$eval('.macro-list option', (o) => o.map((x) => x.value))).includes('AllExecute'), 'в списке есть AllExecute');
  ok(!(await p.$$eval('.macro-list option', (o) => o.map((x) => x.value))).includes('ReplaceInWordDoc'), 'процедуры с параметрами не показаны');
  ok((await p.textContent('.macro-viewer-code')).includes('Объединенеи'), 'код виден (кодировка 1251)');
  // редактор кода: правка, проверка разбора, сохранение, возврат, Esc не выбрасывает набранное
  await p.click('#macro-edit');
  const src = await p.inputValue('textarea.macro-editor');
  await p.fill('textarea.macro-editor', src + '\nSub Новый()\n    MsgBox "ok"\nEnd Sub\n');
  await p.keyboard.press('Escape');
  ok(await p.isVisible('textarea.macro-editor'), 'Esc во время правки окно не закрывает');
  await p.click('#macro-edit-save');
  await p.waitForSelector('.macro-list option[value="Новый"]', { state: 'attached' });
  await p.click('#macro-edit-revert');
  eq(await p.$$eval('.macro-list option[value="Новый"]', (o) => o.length), 0, 'прежний текст возвращён');
  await p.click('#macro-edit');
  await p.fill('textarea.macro-editor', 'Sub Сломано(');
  await p.click('#macro-edit-save');
  ok((await p.textContent('.macro-edit-status')).includes('ещё раз'), 'ошибка разбора показана, без подтверждения не сохраняется');
  await p.click('#macro-edit-cancel');
  await p.click('#macro-edit');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#macro-edit-bas')]);
  const bytes = readFileSync(await dl.path());
  ok(new TextDecoder('windows-1251').decode(bytes).includes('Объединенеи') && dl.suggestedFilename().endsWith('.bas'), '.bas скачивается в Windows-1251');
  await p.click('#macro-edit-cancel');
  await p.selectOption('.macro-list', 'MergeWordDocuments');
  await p.click('.modal button.primary:has-text("Выполнить")');
  await p.click('.modal button:has-text("Отмена")');
  eq(await p.evaluate(() => window.ens.view.state.doc.textContent), '', 'без подтверждения ничего не происходит');
  await openDialog();
  await p.selectOption('.macro-list', 'MergeWordDocuments');
  await p.click('.modal button.primary:has-text("Выполнить")');
  const [folder] = await Promise.all([p.waitForEvent('filechooser'), p.click('.modal button:has-text("Выполнить")')]);
  await folder.setFiles(dir);
  await p.waitForSelector('.modal:has-text("Объединение завершено!")');
  await p.click('.modal button:has-text("ОК")');
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('Второй файл.'));
  const lines = await p.evaluate(() => { const o = []; window.ens.view.state.doc.forEach((n) => o.push(n.textContent)); return o; });
  eq(lines, ['Начало документа.', 'Первый файл.', 'Конец документа.', 'Начало документа.', 'Второй файл.', 'Конец документа.', ''], 'файлы по алфавиту, как в Word');
});

await test('сравнение: версия из истории против текущего документа', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Первая редакция текста');
  await p.evaluate(() => window.ens.snap('named', 'черновик'));
  await p.keyboard.press('End');
  await p.keyboard.type(' с дополнением');
  await p.evaluate(() => window.ens.run('ver.history'));
  await p.click('#dialog button:has-text("Сравнить с исправлениями")');
  await p.waitForSelector('.compare-dialog');
  eq(await p.$eval('select[data-compare="newer"]', (s) => s.value), 'current', 'новая сторона — текущий документ');
  ok((await p.$eval('select[data-compare="older"]', (s) => s.value)).startsWith('v:'), 'старая сторона — версия');
  await p.click('.compare-dialog button.primary');
  const btn = await p.waitForSelector('#dialog:not([hidden]) button:has-text("Не сохранять")', { timeout: 3000 }).catch(() => null);
  if (btn) await btn.click();
  await p.waitForFunction(() => window.ens.listRevisions().length > 0);
  const r = await p.evaluate(() => window.ens.listRevisions().map((x) => [x.kind, window.ens.view.state.doc.textBetween(x.from, x.to)]));
  eq(r, [['ins', ' с дополнением']], 'вставка относительно версии');
  await p.context().close();
});

// --- Список иллюстраций
await test('список иллюстраций: перечень рисунков по подписям обновляется сам, docx — TOC \\c туда и обратно', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
    const cap = (name, t) => s.nodes.paragraph.create(null, [s.text(name + ' '), s.nodes.seq.create({ name }), s.text(' – ' + t)]);
    E.loadDoc(s.nodes.doc.create(null, [P('Начало'), cap('Рисунок', 'Схема'), cap('Таблица', 'Итоги'), cap('Рисунок', 'График')]), E.getMeta(), 'fl');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1)));
  });
  await p.evaluate(() => window.ens.run('insert.figures', 'Рисунок'));
  await p.waitForSelector('.ProseMirror .toc-row');
  const rows = () => p.$$eval('.ProseMirror .toc-row .toc-text', (e) => e.map((x) => x.textContent));
  eq(await rows(), ['Рисунок 1 – Схема', 'Рисунок 2 – График'], 'только рисунки');
  eq(await p.evaluate(() => window.ens.view.state.doc.child(0).textContent), 'ПЕРЕЧЕНЬ РИСУНКОВ', 'заголовок перечня');
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.view.dispatch(E.view.state.tr.insert(E.view.state.doc.content.size, s.nodes.paragraph.create(null, [s.text('Рисунок '), s.nodes.seq.create({ name: 'Рисунок' }), s.text(' – Карта')]))); });
  await p.waitForFunction(() => document.querySelectorAll('.ProseMirror .toc-row').length === 3);
  eq((await rows())[2], 'Рисунок 3 – Карта', 'новая подпись в перечне');
  await p.evaluate(() => window.ens.run('insert.figures', 'Рисунок'));
  eq(await p.evaluate(() => { let n = 0; window.ens.view.state.doc.forEach((x) => { if (x.type.name === 'toc') n++; }); return n; }), 1, 'второй перечень не вставляется');
  const r = await p.evaluate(() => {
    const E = window.ens, bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    return { xml, same: back.doc.eq(E.view.state.doc), lossy: back.meta.lossy };
  });
  ok(r.xml.includes('TOC \\h \\z \\c "Рисунок"'), 'поле TOC \\c');
  ok(r.xml.includes('Рисунок 2 – График'), 'строки в результате поля');
  eq(r.lossy, [], 'без потерь');
  ok(r.same, 'документ тот же после круга');
  await p.context().close();
});

// --- Перекрёстные ссылки
const XR_SETUP = () => {
  const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, s.text(t));
  const cap = (name, t) => s.nodes.paragraph.create({ align: 'center' }, [s.text(name + ' '), s.nodes.seq.create({ name }), s.text(' – ' + t)]);
  E.loadDoc(s.nodes.doc.create(null, [s.nodes.heading.create({ level: 1 }, s.text('Введение')), P('Как видно на , показатели растут.'), cap('Рисунок', 'Схема'), cap('Рисунок', 'График'), s.nodes.heading.create({ level: 1 }, s.text('Итоги'))]), E.getMeta(), 'xr');
};
const xrefs = (p) => p.$$eval('.ProseMirror span.xref', (e) => e.map((x) => x.dataset.text));
await test('лента: размер шрифта и другие списки открываются своим окном под кнопкой, выбор применяется; стрелки кнопок нарисованы (не символом)', async () => {
  const p = await page();
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('Размер'))]), E.getMeta(), 'sz'); E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1, 7))); });
  for (const [w, h] of [[1280, 800], [1000, 420]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    const sel = p.locator('select[data-command="format.fontSize"]');
    const a = await sel.evaluate((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, b: r.bottom }; });
    await sel.dispatchEvent('mousedown');
    await p.waitForSelector('.sel-list');
    const r = await p.$eval('.sel-list', (e) => { const c = e.getBoundingClientRect(); return { l: c.left, t: c.top, b: c.bottom }; });
    ok(Math.abs(r.l - a.l) <= 1.5, `${w}x${h}: левый край списка ${r.l} против ${a.l}`);
    ok(!(r.t < a.b - 1 && r.b > a.t + 1) && r.b <= h + 1, `${w}x${h}: список не заезжает на кнопку и не выходит за окно`);
    await p.keyboard.press('Escape');
    await p.waitForSelector('.sel-list', { state: 'detached' });
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.waitForTimeout(300);
  await p.locator('select[data-command="format.fontSize"]').dispatchEvent('mousedown');
  await p.click('.sel-list .sel-row[data-value="20"]');
  eq(await p.evaluate(() => { let s; window.ens.view.state.doc.descendants((n) => { if (n.isText) { const m = n.marks.find((q) => q.type.name === 'textStyle'); if (m) s = m.attrs.size; } }); return s; }), 20, 'выбранный размер применён к выделению');
  const arrow = await p.$eval('.ribbon .split-arrow', (e) => { const c = getComputedStyle(e, '::after'); return { txt: e.textContent, w: c.borderTopWidth }; });
  eq(arrow.txt, '', 'у стрелки нет текстового символа');
  eq(arrow.w, '4px', 'стрелка нарисована границами');
});

await test('нумерация заголовков из docx: номера идут 1, 2, 3 через прерывающие абзацы и стоят в одной строке с текстом по центру; круг docx', async () => {
  const p = await page();
  const arr = fixture('heading-numbers.docx');
  const r = await p.evaluate((arr) => {
    const E = window.ens;
    const a = E.importDocx(new Uint8Array(arr));
    const b = E.importDocx(E.exportDocx(a.doc, a.meta, 'hn'));
    const orders = (doc) => { const o = []; doc.descendants((n) => { if (n.type.name === 'ordered_list') o.push(n.attrs.order); }); return o; };
    E.loadDoc(b.doc, b.meta, 'hn');
    return { first: orders(a.doc), bytes: [...E.exportDocx(a.doc, a.meta, 'hn')] };
  }, arr);
  eq(r.first, [1, 2, 3], 'каждый следующий список заголовков продолжает счёт');
  await p.waitForTimeout(600);
  const again = await p.$$eval('.ProseMirror li.numbered .num', (e) => e.map((x) => x.textContent));
  eq(again, ['1.', '2.', '3.'], 'после круга docx те же номера (старт уровня записан в numbering.xml)');
  await p.evaluate((arr) => { const E = window.ens; const a = E.importDocx(new Uint8Array(arr)); E.loadDoc(a.doc, a.meta, 'hn'); }, arr);
  await p.waitForTimeout(800);
  const m = await p.evaluate(() => {
    const lis = [...document.querySelectorAll('.ProseMirror li.numbered')];
    const page = document.querySelector('.ProseMirror').getBoundingClientRect();
    return lis.map((li) => {
      const n = li.querySelector('.num'), pr = li.querySelector('p');
      const range = document.createRange(); range.selectNodeContents(pr);
      const tr = [...range.getClientRects()].filter((q) => q.width > 0);
      const left = Math.min(...tr.map((q) => q.left)), right = Math.max(...tr.map((q) => q.right));
      const pc = pr.getBoundingClientRect();
      return { label: n.textContent, mid: Math.round((left + right) / 2 - (pc.left + pc.right) / 2), numLeft: Math.round(n.getBoundingClientRect().left - left) };
    });
  });
  eq(m.map((x) => x.label), ['1.', '2.', '3.'], 'подписи номеров');
  ok(m.every((x) => Math.abs(x.mid) <= 3 && x.numLeft === 0), `номер и текст центрируются вместе: ${JSON.stringify(m)}`);
});

await test('перекрёстные ссылки: на подпись (номер), на заголовок (текст), «выше/ниже»; номера обновляются сами, Ctrl+щелчок — к цели', async () => {
  const p = await page();
  await p.evaluate(XR_SETUP);
  // Курсор после «на » во втором абзаце.
  await p.evaluate(() => { const E = window.ens; let at = 0; E.view.state.doc.forEach((n, pos) => { if (n.textContent.startsWith('Как видно')) at = pos + 1 + 'Как видно на '.length; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, at))); });
  await p.evaluate(() => window.ens.run('insert.xref'));
  await p.waitForSelector('.xref-dialog .xref-list option');
  eq(await p.$$eval('.xref-dialog .xref-list option', (o) => o.map((x) => x.textContent)), ['Рисунок 1 – Схема', 'Рисунок 2 – График'], 'подписи в списке');
  await p.selectOption('.xref-dialog .xref-list', '1');
  await p.click('.xref-dialog button.primary');
  eq(await xrefs(p), ['рисунок 2'], 'ссылка на рисунок 2');
  // Ссылка на заголовок целиком и «ниже».
  await p.evaluate(() => window.ens.run('insert.xref'));
  await p.waitForSelector('.xref-dialog');
  await p.selectOption('.xref-dialog select[aria-label="Тип ссылки"]', 'heading');
  await p.selectOption('.xref-dialog .xref-list', '1');
  await p.selectOption('.xref-dialog select[aria-label="Вставить ссылку на"]', 'text');
  await p.click('.xref-dialog button.primary');
  await p.evaluate(() => window.ens.run('insert.xref'));
  await p.waitForSelector('.xref-dialog');
  await p.selectOption('.xref-dialog select[aria-label="Вставить ссылку на"]', 'above');
  await p.click('.xref-dialog button.primary');
  eq(await xrefs(p), ['рисунок 2', 'Итоги', 'ниже'], 'три вида ссылок');
  // Новый рисунок выше — номер в ссылке сдвигается сам.
  await p.evaluate(() => { const E = window.ens, s = E.schema; let at = 0; E.view.state.doc.forEach((n, pos) => { if (!at && n.textContent.includes('Схема')) at = pos; }); E.view.dispatch(E.view.state.tr.insert(at, s.nodes.paragraph.create(null, [s.text('Рисунок '), s.nodes.seq.create({ name: 'Рисунок' }), s.text(' – Новый')]))); });
  eq((await xrefs(p))[0], 'рисунок 3', 'номер обновился сам');
  // Ctrl+щелчок — к цели.
  await p.keyboard.down('Control');
  await p.click('.ProseMirror span.xref >> nth=0');
  await p.keyboard.up('Control');
  eq(await p.evaluate(() => window.ens.view.state.selection.$from.parent.textContent), 'Рисунок  – График', 'курсор у цели');
  await p.context().close();
});
await test('перекрёстные ссылки: удаление цели — «‹нет цели›», предупреждение и список; docx — поля REF/PAGEREF туда и обратно', async () => {
  const p = await page();
  await p.evaluate(XR_SETUP);
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 14))); });
  for (const show of ['label', 'page']) {
    await p.evaluate(() => window.ens.run('insert.xref'));
    await p.waitForSelector('.xref-dialog');
    await p.selectOption('.xref-dialog select[aria-label="Вставить ссылку на"]', show);
    await p.click('.xref-dialog button.primary');
  }
  await p.waitForFunction(() => [...document.querySelectorAll('.ProseMirror span.xref')].map((e) => e.dataset.text).join() === 'рисунок 1,1');
  const r = await p.evaluate(() => {
    const E = window.ens, bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const back = E.importDocx(bytes);
    return { xml, same: back.doc.eq(E.view.state.doc), lossy: back.meta.lossy };
  });
  ok(/<w:fldSimple w:instr=" REF _Ref\w+ \\h "><w:r><w:t xml:space="preserve">рисунок 1<\/w:t>/.test(r.xml), 'REF с текстом');
  ok(/w:instr=" PAGEREF _Ref\w+ \\h "/.test(r.xml) && /<w:bookmarkStart w:id="\d+" w:name="_Ref\w+"\/>/.test(r.xml), 'PAGEREF и скрытая закладка цели');
  eq(r.lossy, [], 'без потерь');
  ok(r.same, 'документ тот же после круга');
  // Удаляем абзац-цель.
  await p.evaluate(() => { const E = window.ens; let at = 0, size = 0; E.view.state.doc.forEach((n, pos) => { if (!at && n.textContent.includes('Схема')) { at = pos; size = n.nodeSize; } }); E.view.dispatch(E.view.state.tr.delete(at, at + size)); });
  eq(await xrefs(p), ['‹нет цели›', '‹нет цели›'], 'ссылки без цели видны');
  await p.waitForSelector('#toast:not([hidden])');
  ok((await p.textContent('#toast')).includes('без цели — 2'), 'предупреждение');
  await p.evaluate(() => window.ens.run('insert.xref'));
  await p.waitForSelector('.xref-dialog');
  ok((await p.textContent('.xref-broken-list')).includes('Ссылки без цели: 2'), 'список в окне');
  await p.click('.xref-dialog button:has-text("Отмена")');
  await p.evaluate(() => window.ens.view.focus());
  await p.keyboard.press('Control+KeyZ');
  eq(await xrefs(p), ['рисунок 1', '1'], 'отмена возвращает цель');
  await p.context().close();
});
// --- Вставка: иллюстрации
const images = (p) => p.evaluate(() => { const out = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') out.push({ src: n.attrs.src.slice(0, 22), w: n.attrs.width, h: n.attrs.height, alt: n.attrs.alt, href: n.marks.find((m) => m.type.name === 'link')?.attrs.href ?? null }); }); return out; });
await test('иллюстрации: фигура с текстом и значок из поиска вставляются картинкой PNG', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('insert.shape'));
  await p.waitForSelector('.graphics-dialog .gfx-grid button');
  await p.click('.graphics-dialog .gfx-grid button[title="Звезда"]');
  await p.fill('.graphics-dialog input[aria-label="Текст фигуры"]', 'Важно');
  ok(await p.$('.graphics-dialog .gfx-preview svg polygon'), 'предпросмотр');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
  await p.evaluate(() => window.ens.run('insert.icon'));
  await p.waitForSelector('.graphics-dialog input[type=search]');
  await p.fill('.graphics-dialog input[type=search]', 'почта');
  eq(await p.$$eval('.graphics-dialog .gfx-grid button', (b) => b.length), 1, 'поиск значка по-русски');
  await p.click('.graphics-dialog .gfx-grid button');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 2; });
  // Фигура вставляется плавающей (перед текстом) и сразу перетаскивается; значок — строчный, как раньше.
  const fl = await p.evaluate(() => { const o = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') o.push(n.attrs.float?.mode ?? null); }); return o; });
  eq(fl, ['front', 'front'], 'фигура и значок плавающие «перед текстом» (рисунки по умолчанию перед текстом)');
  const r = await images(p);
  eq(r.map((x) => [x.src, x.alt]), [['data:image/png;base64,', 'Фигура: звезда — Важно'], ['data:image/png;base64,', 'Значок: почта']], 'картинки PNG с описанием');
  eq([r[0].w, r[0].h, r[1].w], [151, 95, 76], 'размеры: 4×2,5 см и средний значок');
  await p.context().close();
});
await test('иллюстрации: диаграмма из таблицы под курсором встаёт под таблицей, данные — в описании', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema, P = (t) => s.nodes.paragraph.create(null, t ? s.text(t) : null);
    const row = (...t) => s.nodes.table_row.create(null, t.map((x) => s.nodes.table_cell.create(null, P(x))));
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.table.create(null, [row('Год', 'Доход', 'Расход'), row('2024', '120', '90'), row('2025', '150,5', '100')]), P('После')]), E.getMeta(), 'ch');
    E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 4)));
  });
  await p.evaluate(() => window.ens.run('insert.chart'));
  await p.waitForSelector('.graphics-dialog .gfx-preview svg rect');
  eq(await p.$$eval('.graphics-dialog .gfx-preview svg rect[fill="#4472C4"]', (e) => e.length) >= 2, true, 'столбцы первого ряда');
  await p.fill('.graphics-dialog input[aria-label="Название диаграммы"]', 'Доходы и расходы');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
  const r = await p.evaluate(() => { const d = window.ens.view.state.doc; return { second: d.child(1).firstChild?.type.name, alt: d.child(1).firstChild?.attrs.alt }; });
  eq(r.second, 'image', 'диаграмма сразу под таблицей');
  eq(r.alt, 'Диаграмма (гистограмма): Доходы и расходы. ; Доход; Расход\n2024; 120; 90\n2025; 150.5; 100', 'данные в описании');
  await p.context().close();
});
await test('иллюстрации: схема-процесс и оргструктура, видео-обложка со ссылкой — и в docx ссылка остаётся', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('insert.scheme'));
  await p.waitForSelector('.graphics-dialog .gfx-preview svg');
  eq(await p.$$eval('.graphics-dialog .gfx-preview svg rect', (e) => e.length), 4, 'процесс: четыре блока');
  await p.selectOption('.graphics-dialog select[aria-label="Вид схемы"]', 'hierarchy');
  eq(await p.$$eval('.graphics-dialog .gfx-preview svg rect', (e) => e.length), 6, 'иерархия: шесть блоков');
  ok(await p.$('.graphics-dialog .gfx-preview svg path'), 'линии подчинения');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
  await p.evaluate(() => window.ens.run('insert.video'));
  await p.waitForSelector('#dialog input[aria-label="Адрес видео"]');
  await p.fill('#dialog input[aria-label="Адрес видео"]', 'не адрес');
  await p.click('#dialog button.primary');
  ok((await p.textContent('#dialog')).includes('http'), 'проверка адреса');
  await p.fill('#dialog input[aria-label="Адрес видео"]', 'https://rutube.ru/video/abc/');
  await p.fill('#dialog input[aria-label="Название видео"]', 'Инструкция');
  await p.click('#dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 2; });
  const r = await images(p);
  ok(r[0].alt.startsWith('Схема (иерархия): Директор;'), r[0].alt);
  eq([r[1].alt, r[1].href, r[1].w], ['Видео: Инструкция — https://rutube.ru/video/abc/', 'https://rutube.ru/video/abc/', 480], 'обложка видео со ссылкой');
  const back = await p.evaluate(() => {
    const E = window.ens, bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const b = E.importDocx(bytes); const out = []; b.doc.descendants((n) => { if (n.type.name === 'image') out.push([n.attrs.alt, n.marks.find((m) => m.type.name === 'link')?.attrs.href ?? null]); });
    return { out, hyper: /<w:hyperlink r:id="rId\d+"[^>]*><w:r><w:drawing>/.test(xml), lossy: b.meta.lossy };
  });
  ok(back.hyper, 'в docx обложка внутри гиперссылки');
  eq(back.out[1], ['Видео: Инструкция — https://rutube.ru/video/abc/', 'https://rutube.ru/video/abc/'], 'ссылка и описание после круга');
  eq(back.lossy, [], 'без потерь');
  await p.context().close();
});
await test('помощник «У. Болт»: выключен по умолчанию, включается в «Параметрах», замечает двойной пробел', async () => {
  const p = await page();
  ok(!(await p.$('.bolt')), 'по умолчанию помощника нет');
  await p.click('.ProseMirror');
  await p.keyboard.press('Alt+KeyF');
  await p.click('.text-backstage [data-go="options"]');
  await p.check('.text-backstage input[data-set="helper"]');
  await p.waitForSelector('.bolt');
  await p.keyboard.press('Escape');
  await p.click('.ProseMirror');
  await p.keyboard.type('Сумма  договора');
  await p.waitForFunction(() => /Два пробела/.test(document.querySelector('.bolt-bubble')?.textContent ?? ''));
  ok(await p.$eval('.bolt-bubble', (b) => !b.hidden), 'облачко видно');
  // Убрать помощника крестиком — настройка выключается и переживает перезапуск.
  await p.click('.bolt-x');
  ok(!(await p.$('.bolt')), 'помощник убран');
  await p.reload();
  await p.waitForFunction(() => window.ens);
  ok(!(await p.$('.bolt')), 'после перезапуска выключен');
  await p.context().close();
});
await test('печать и PDF: помощник, частицы темы и украшения не печатаются, документ на месте', async () => {
  const p = await page();
  await p.evaluate(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, themeMotion: true, helper: true, theme: 'newyear' })));
  await p.reload();
  await p.waitForSelector('.ProseMirror');
  await p.waitForTimeout(2500);
  await p.emulateMedia({ media: 'print' });
  const r = await p.evaluate(() => {
    const fixedVisible = [...document.querySelectorAll('body *')].filter((e) => { const c = getComputedStyle(e); const q = e.getBoundingClientRect(); return c.position === 'fixed' && c.display !== 'none' && c.visibility !== 'hidden' && q.width > 0; }).map((e) => `${e.tagName}.${String(e.className).slice(0, 30)}`);
    const desk = document.querySelector('.deskgrid');
    return { fixedVisible, desk: !!desk && getComputedStyle(desk).display !== 'none', bolt: !!document.querySelector('.bolt') };
  });
  ok(r.bolt, 'помощник на экране есть (иначе проверка бессмысленна)');
  eq(r.fixedVisible, [], 'в печати нет плавающих элементов поверх листа');
  ok(r.desk, 'область документа печатается');
  await p.emulateMedia({ media: 'screen' });
});

await test('пасхалки: =ENS() и Enter — версия без следа в документе, семь щелчков по логотипу — авторы', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('=ENS()');
  await p.keyboard.press('Enter');
  ok(/ENS-Text \d+\.\d+\.\d+/.test(await p.$eval('#toast', (t) => t.textContent)), 'сообщение с версией ENS-Text');
  eq(await text(p), '', 'набранное «=ENS()» убрано, новый абзац не создан');
  await p.keyboard.type('Обычный текст');
  await p.keyboard.press('Enter');
  eq(await text(p), 'Обычный текст|', 'обычный Enter работает как раньше');
  await p.keyboard.press('Alt+KeyF');
  await p.waitForSelector('.text-backstage .bs-logo');
  for (let i = 0; i < 7; i++) await p.click('.text-backstage .bs-logo');
  await p.waitForSelector('.credits');
  ok((await p.textContent('.credits')).includes('ENS-Text'), 'экран авторов про ENS-Text');
  const cr = await p.textContent('.credits');
  ok(cr.includes('Н. С. Едренников'), `автор с отчеством: ${cr}`);
  ok(!/Wedlor|Markonx|Спасибо за идеи/.test(cr), 'благодарности ENS-Table в ENS-Text не показываются');
  await p.click('.credits');
  ok(!(await p.$('.credits')), 'закрывается щелчком');
  await p.context().close();
});
await test('лента «Шрифт»: кнопки «Увеличить / Уменьшить размер шрифта» меняют размер на шаг списка', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Размер');
  await p.keyboard.press('Shift+Home');
  const size = () => p.$eval('select[data-command="format.fontSize"]', (e) => e.value);
  const s0 = Number(await size());
  await p.click('.btn[data-command="format.sizeUp"]');
  const s1 = Number(await size());
  ok(s1 > s0, `увеличение: ${s0} → ${s1}`);
  await p.click('.btn[data-command="format.sizeDown"]');
  await p.click('.btn[data-command="format.sizeDown"]');
  const s2 = Number(await size());
  ok(s2 < s0, `уменьшение: ${s0} → ${s2}`);
  await p.context().close();
});
await test('напоминание «не сохранялся N минут»: пропадает, когда сохранили значком дискеты в шапке', async () => {
  const p = await page();
  await p.clock.install();
  await p.reload(); // таймеры страницы должны стартовать уже на подменённых часах
  await p.waitForFunction(() => window.ens);
  await p.evaluate(() => { window.ens.run('ver.reminder', '5'); });
  await p.click('.ProseMirror');
  await p.keyboard.type('правка');
  await p.clock.runFor(6 * 60_000);
  const note = () => p.evaluate(() => { const n = document.getElementById('notice'); return n.hidden ? '' : n.textContent; });
  ok((await note()).includes('не сохранялся'), `напоминание показано: «${await note()}»`);
  await p.click('#qa-save');
  await p.click('.modal button.primary'); // новый документ: имя файла
  await p.clock.runFor(1000);
  eq(await note(), '', 'после значка дискеты напоминание исчезло');
  await p.context().close();
});
// Версия для РЕД ОС 7: окно Chromium и помощник на 127.0.0.1. Помощника изображает перехват запросов /api/*.
async function localApp(query, helper) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  const calls = [];
  // Перехват на уровне контекста: письмо помощнику при закрытии уходит, когда страницы уже нет.
  await ctx.route('**/api/**', async (route) => {
    const cmd = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataBuffer();
    calls.push({ cmd, body: body ? body.toString() : '' });
    const r = helper?.(cmd, body);
    if (r instanceof Uint8Array || Buffer.isBuffer(r)) return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(r) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(r ?? null) });
  });
  await p.goto(`http://127.0.0.1:${PORT}/?t=k${query}`);
  await p.waitForSelector('.ProseMirror');
  await p.waitForFunction(() => window.ens);
  return { p, calls };
}
await test('РЕД ОС 7, закрытие окна: со свежим снимком браузер не спрашивает — «Сохранить изменения?» спросит помощник', async () => {
  const { p, calls } = await localApp('', (cmd) => (cmd === 'recovery_list' ? [] : null));
  await p.click('.ProseMirror');
  await p.keyboard.type('Важный текст');
  await p.waitForFunction(() => true);
  // Снимок пишется через 1,5 с после правки.
  for (let i = 0; i < 40 && !calls.some((c) => c.cmd === 'recovery_snapshot' && c.body.includes('Важный текст')); i++) await p.waitForTimeout(100);
  ok(calls.some((c) => c.cmd === 'recovery_snapshot' && c.body.includes('Важный текст')), 'снимок записан');
  // Закрытие окна: события те же, что шлёт браузер; письмо помощнику перехватываем в самой странице.
  const r = await p.evaluate(async () => {
    const sent = [];
    navigator.sendBeacon = (url, body) => { sent.push({ url: String(url), body }); return true; };
    // Снимок отмечается записанным, когда помощник ответил; под нагрузкой ответ доходит до страницы не сразу.
    let bu;
    for (let i = 0; i < 30; i++) {
      bu = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(bu);
      if (!bu.defaultPrevented) break;
      await new Promise((res) => setTimeout(res, 100));
    }
    window.dispatchEvent(new Event('pagehide'));
    return Promise.all(sent.map(async (x) => ({ url: x.url, body: await x.body.text() }))).then((list) => ({ prompted: bu.defaultPrevented, list }));
  });
  ok(!r.prompted, 'окно браузера «Покинуть сайт?» не нужно: все правки уже в снимке');
  const closed = r.list.find((x) => x.url.includes('/api/window_closed'));
  ok(closed, 'помощнику сообщили о закрытии');
  const b = JSON.parse(closed.body);
  eq([b.clean, b.ask, b.title], [false, true, 'Документ1'], 'помощник спросит «Сохранить изменения?»');
  await p.context().close();
});
await test('РЕД ОС 7, закрытие окна: правка ещё не в снимке — запасной путь, окно браузера не даёт закрыть молча', async () => {
  const { p, calls } = await localApp('', (cmd) => (cmd === 'recovery_list' ? [] : null));
  await p.click('.ProseMirror');
  await p.keyboard.type('Свежая правка');
  let dialogShown = false;
  p.on('dialog', (d) => { dialogShown = true; void d.dismiss(); });
  await p.close({ runBeforeUnload: true });
  for (let i = 0; i < 20 && !dialogShown; i++) await new Promise((r) => setTimeout(r, 100));
  ok(dialogShown, 'браузер спросил, закрывать ли окно');
  ok(!calls.some((c) => c.cmd === 'window_closed' && JSON.parse(c.body).ask), 'помощник не спрашивает о снимке, которого нет');
});
await test('макросы, настольная версия: открытый .docm сохраняется в тот же .docm с проектом; в .docx только после предупреждения', async () => {
  const docm = Buffer.from(fixture('macros.docm'));
  const saved = [];
  let target = '/home/u/copy.docx';
  const { p, calls } = await localApp('&open=/home/u/a.docm', (cmd, body) => {
    if (cmd === 'inspect_file') return { kind: 'docx', size: docm.length, modified_ms: 5, readonly: false, name: 'a.docm' };
    if (cmd === 'read_file') return docm;
    if (cmd === 'save_file') { saved.push(body); return 6; }
    if (cmd === 'pick_save') return target;
    if (cmd === 'recovery_list') return [];
    return null;
  });
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('Документ с макросом'));
  const files = (b) => p.evaluate((a) => Object.keys(window.ens.unzip(new Uint8Array(a))), [...b]);
  eq(saved.length, 0, 'открытие ничего не пишет');
  await p.click('.ProseMirror');
  await p.keyboard.type('Правка. ');
  await p.keyboard.press('Control+KeyS');
  for (let i = 0; i < 50 && saved.length < 1; i++) await p.waitForTimeout(100);
  ok((await files(saved[0])).includes('word/vbaProject.bin'), 'Ctrl+S: проект на месте');
  await p.evaluate(() => window.ens.run('file.saveAs'));
  await p.click('#dialog button:text-is("Отмена")');
  eq(saved.length, 1, 'после отмены ничего не записано');
  await p.evaluate(() => window.ens.run('file.saveAs'));
  await p.click('#dialog button:text-is("Сохранить без макросов")');
  for (let i = 0; i < 50 && saved.length < 2; i++) await p.waitForTimeout(100);
  ok(!(await files(saved[1])).some((n) => /vba/i.test(n)), 'в .docx проекта нет');
  ok(calls.some((c) => c.cmd === 'pick_save' && c.body.includes('a.docm')), 'по умолчанию предлагается .docm');
});
await test('РЕД ОС 7, после вопроса помощника: окно снова открывает тот же документ, прежний снимок удаляется после нового', async () => {
  const p0 = await page();
  const snap = await p0.evaluate(() => {
    const E = window.ens, s = E.schema;
    return JSON.stringify({ doc: s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('Возвращённый текст'))]).toJSON(), meta: E.getMeta(), name: 'Отчёт' });
  });
  await p0.context().close();
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const helper = (cmd) => {
    if (cmd === 'recovery_list') return [];
    if (cmd === 'recovery_meta') return { source_path: '', title: 'Отчёт', source_modified_ms: 0, snapshot_ms: 1, journal_entries: 0, format: version };
    if (cmd === 'recovery_load_snapshot') return Buffer.from(snap);
    if (cmd === 'recovery_load_journal') return Buffer.alloc(0);
    return null;
  };
  const { p, calls } = await localApp('&recover=S1/D1&title=%D0%9E%D1%82%D1%87%D1%91%D1%82&reopen=1', helper);
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('Возвращённый текст'));
  for (let i = 0; i < 30 && !calls.some((c) => c.cmd === 'recovery_discard'); i++) await p.waitForTimeout(100);
  const order = calls.map((c) => c.cmd).filter((c) => c === 'recovery_snapshot' || c === 'recovery_discard');
  eq(order.slice(0, 2), ['recovery_snapshot', 'recovery_discard'], 'прежний снимок удалён после записи нового');
  eq(JSON.parse(calls.find((c) => c.cmd === 'recovery_discard').body), { session: 'S1', id: 'D1' }, 'удалён именно прежний снимок');
  ok(!(await p.title()).includes('восстановлено'), `заголовок без «(восстановлено)»: ${await p.title()}`);
  await p.context().close();
});
await test('значок окна: у страницы свой значок ENS-Text (иначе в окне Chromium на РЕД ОС 7 — значок браузера)', async () => {
  const p = await page();
  const href = await p.$eval('link[rel="icon"]', (l) => l.href);
  const size = await p.evaluate((h) => new Promise((res) => { const i = new Image(); i.onload = () => res([i.width, i.height]); i.onerror = () => res(null); i.src = h; }), href);
  eq(size, [128, 128], `значок ${href} загружается`);
  await p.context().close();
});
await test('окно, закрытое при построении (опустевший список восстановления), не оставляет пустую плашку поверх текста', async () => {
  const p = await page();
  await p.evaluate(() => window.ens.dialog((box, close) => { close(); }, false));
  ok(await p.$eval('#dialog', (d) => d.hidden && d.childElementCount === 0), 'оверлей скрыт и пуст');
  // Обычное окно по-прежнему показывается.
  await p.evaluate(() => window.ens.dialog((box) => { box.append('Проверка'); }));
  ok(await p.$eval('#dialog', (d) => !d.hidden && d.textContent.includes('Проверка')), 'обычное окно видно');
  await p.context().close();
});

await test('рисунки: Shift сохраняет пропорции на любой ручке, фигура без Shift свободна; умные направляющие по размеру и отступам', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  const load = (imgs) => p.evaluate(({ png, imgs }) => {
    const E = window.ens, s = E.schema;
    const kids = [];
    imgs.forEach((o, i) => { if (i) kids.push(s.text(' ')); kids.push(s.nodes.image.create({ src: png, ...o })); });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, kids), s.nodes.paragraph.create(null, s.text('Вторая строка'))]), E.getMeta(), 'sg');
  }, { png: PNG, imgs });
  const all = () => p.evaluate(() => { const a = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') a.push(n.attrs); }); return a; });
  const drag = async (sel, dx, dy, shift = false, hold = false) => {
    const b = await (await p.$(sel)).boundingBox();
    await p.mouse.move(b.x + 4, b.y + 4);
    if (shift) await p.keyboard.down('Shift');
    await p.mouse.down();
    await p.mouse.move(b.x + 4 + dx, b.y + 4 + dy, { steps: 6 });
    if (hold) return;
    await p.mouse.up();
    if (shift) await p.keyboard.up('Shift');
    await p.waitForTimeout(200);
  };
  const select = async (i) => {
    const boxes = await p.$$('.ProseMirror img[src^="data:"]');
    const b = await boxes[i].boundingBox();
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await p.waitForSelector('.img-ov:not([hidden]) .img-h-se');
  };

  // Shift + боковая ручка: пропорции сохраняются (без Shift менялась бы только ширина)
  await load([{ width: 120, height: 80 }]);
  await p.waitForTimeout(300);
  await select(0);
  await drag('.img-h-e', 60, 0, true);
  let a = (await all())[0];
  ok(Math.abs(a.width - 180) <= 2 && Math.abs(a.height - 120) <= 2, `Shift+боковая: ${a.width}×${a.height}, пропорции 3:2`);
  // Shift + нижняя ручка: меняется и ширина
  await drag('.img-h-s', 0, 30, true);
  a = (await all())[0];
  ok(Math.abs(a.width / a.height - 1.5) < 0.03 && a.height > 140, `Shift+нижняя: ${a.width}×${a.height}, пропорции 3:2`);

  // Фигура: угловая ручка свободна, с Shift — пропорции
  await load([{ width: 120, height: 80, alt: 'Фигура: прямоугольник' }]);
  await p.waitForTimeout(300);
  await select(0);
  await drag('.img-h-se', 60, 10);
  a = (await all())[0];
  ok(Math.abs(a.width - 180) <= 2 && Math.abs(a.height - 90) <= 2, `фигура без Shift свободна: ${a.width}×${a.height}`);
  await drag('.img-h-se', 30, 0, true);
  a = (await all())[0];
  ok(Math.abs(a.width / a.height - 2) < 0.04, `фигура с Shift держит пропорции: ${a.width}×${a.height}`);

  // Умные направляющие: ширина второго рисунка «прилипает» к ширине первого и подписана
  await load([{ width: 120, height: 80 }, { width: 100, height: 50 }]);
  await p.waitForTimeout(300);
  await select(1);
  await drag('.img-h-e', 18, 0, false, true);
  eq(await p.$eval('.sg-label', (e) => e.textContent).catch(() => ''), 'Та же ширина', 'при перетаскивании показана подпись «Та же ширина»');
  eq((await p.$$('.sg-match')).length, 1, 'совпавший объект подсвечен');
  await p.mouse.up();
  await p.waitForTimeout(200);
  a = (await all())[1];
  eq(a.width, 120, 'ширина привязалась к ширине соседа');
  ok((await p.$$('.sg-layer')).length === 0 && (await p.$$('.sg-match')).length === 0, 'после отпускания направляющие убраны');

  // Плавающие: левый край выравнивается по соседу
  const fl = (hOff, vOff) => ({ mode: 'behind', hRel: 'page', hOff, hAlign: null, vRel: 'page', vOff, vAlign: null, dist: [0, 0, 8, 8] });
  await load([{ width: 120, height: 80, float: fl(200, 300) }, { width: 100, height: 60, float: fl(400, 520) }]);
  await p.waitForTimeout(400);
  const fb = await (await p.$$('.ProseMirror img.fl-behind'))[1].boundingBox();
  await p.keyboard.down('Alt');
  await p.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await p.keyboard.up('Alt');
  await p.waitForSelector('.img-ov.abs:not([hidden])');
  const body = await (await p.$('.img-ov-body')).boundingBox();
  await p.mouse.move(body.x + 20, body.y + 20);
  await p.mouse.down();
  await p.mouse.move(body.x + 20 - 197, body.y + 20 - 3, { steps: 8 });
  ok((await p.$$eval('.sg-label', (l) => l.map((x) => x.textContent))).includes('По левому краю'), 'при переносе показана подпись «По левому краю»');
  await p.mouse.up();
  await p.waitForTimeout(300);
  a = (await all())[1];
  eq(a.float.hOff, 200, 'левый край привязался к левому краю соседа');
  await p.context().close();
});


await test('обезличивание: окно, колонтитул, сноска, примечание; результат — новый файл, исходник не тронут', async () => {
  const p = await page();
  const files = [];
  p.on('download', (d) => files.push(d));
  // Chromium без окна называет скачанные файлы с кириллицей просто «download»: имена берём из атрибута ссылки.
  await p.evaluate(() => {
    window.__dl = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__dl.push(this.download); return click.call(this); };
  });
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const doc = (t) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
    const fn = s.nodes.footnote.create({ content: [{ type: 'paragraph', content: [{ type: 'text', text: 'См. приказ, исполнитель Сидоров С. С.' }] }], end: false });
    const cm = s.marks.comment.create({ id: 1, author: 'Кузнецова Анна Петровна', date: '', text: 'Позвоните +7 916 123-45-67', replies: [], done: false });
    const m = E.getMeta();
    m.hf = { ...m.hf, header: doc('Директор А. Б. Петров') };
    E.loadDoc(s.nodes.doc.create(null, [
      s.nodes.paragraph.create(null, [s.text('Подписал Иванов Иван Иванович, почта ivan@example.org. Снова Иванов Иван Иванович.'), fn]),
      s.nodes.paragraph.create(null, s.text('Это примечание', [cm])),
    ]), m, 'anon');
  });
  const before = await p.evaluate(() => window.ens.view.state.doc.textContent);
  await p.evaluate(() => window.ens.run('review.anonymize'));
  await p.waitForSelector('.anon-modal');
  ok(await p.$eval('.anon-warn', (e) => /не гарантирует полноты/.test(e.textContent)), 'предупреждение о неполноте видно');
  await p.click('.anon-modal button.primary');
  await p.waitForSelector('.anon-row');
  const rows = await p.$$eval('.anon-row', (r) => r.map((x) => x.querySelector('.anon-orig').textContent + ' → ' + x.querySelector('.anon-alias').textContent));
  ok(rows.includes('Иванов Иван Иванович → Лицо 1'), `найдено ФИО: ${rows.join(' | ')}`);
  ok(rows.some((x) => x.startsWith('ivan@example.org')), 'найдена почта');
  ok(rows.some((x) => x.includes('Петров')), 'найден колонтитул');
  ok(rows.some((x) => x.startsWith('Сидоров С. С.')), 'найдена сноска');
  ok(rows.some((x) => x.startsWith('+7 916 123-45-67')), 'найден телефон в примечании');
  await p.click('.anon-modal button:has-text("Создать копию")');
  await p.waitForFunction(() => document.querySelector('#toast') && /Создана копия/.test(document.querySelector('#toast').textContent));
  await p.waitForTimeout(300);
  ok(files.length === 2, `скачано файлов: ${files.length}`);
  const names = await p.evaluate(() => window.__dl);
  ok(names.includes('anon (обезличено).docx') && names.includes('anon.ensmap.xlsx'), `имена: ${names.join(', ')}`);
  const docFile = files[0];
  const bytes = await new Promise((res) => docFile.createReadStream().then((st) => { const c = []; st.on('data', (d) => c.push(d)); st.on('end', () => res([...Buffer.concat(c)])); }));
  const after = await p.evaluate((b) => {
    const E = window.ens;
    const r = E.importDocx(new Uint8Array(b));
    const flat = (j) => JSON.stringify(j);
    const fnNodes = [];
    r.doc.descendants((n) => { if (n.type.name === 'footnote') fnNodes.push(flat(n.attrs.content)); });
    const cm = [];
    r.doc.descendants((n) => { n.marks.forEach((m) => { if (m.type.name === 'comment') cm.push(m.attrs.author + '|' + m.attrs.text); }); });
    return { text: r.doc.textContent, fn: fnNodes.join(), cm: cm.join(), hdr: flat(r.meta.hf.header), orig: E.view.state.doc.textContent };
  }, bytes);
  ok(/^Подписал Лицо 1, почта Email 1\. Снова Лицо 1\./.test(after.text), `текст: ${after.text}`);
  ok(!/Иванов|ivan@/.test(after.text + after.fn + after.cm + after.hdr), 'в копии нет исходных данных');
  ok(/Лицо \d/.test(after.fn), `сноска: ${after.fn}`);
  ok(/Лицо \d\|Позвоните Телефон 1/.test(after.cm), `примечание: ${after.cm}`);
  ok(/Лицо \d/.test(after.hdr), `колонтитул: ${after.hdr}`);
  eq(after.orig, before, 'открытый документ не изменился');
  await p.context().close();
});
// Chromium 128 (РЕД ОС 7): clipboard.read() без разрешения не отклоняется, а ждёт ответа и не завершается.
// Специальная вставка не должна зависать: через ~600 мс включается запасной путь «Нажмите Ctrl+V».
await test('специальная вставка: clipboard.read() не завершается (Chromium 128) — запасной путь Ctrl+V', async () => {
  const p = await page();
  await p.evaluate(() => { navigator.clipboard.read = () => new Promise(() => {}); });
  await p.evaluate(() => { const E = window.ens; E.loadDoc(E.schema.nodes.doc.create(null, [E.schema.nodes.paragraph.create()]), E.getMeta(), 'n'); });
  await p.click('.ProseMirror');
  await p.keyboard.press('Control+Alt+KeyV');
  await p.waitForSelector('#dialog:not([hidden]) .paste-opts');
  await p.check('#dialog input[value="table"]');
  await p.click('#dialog button.primary');
  await p.waitForFunction(() => document.body.innerText.includes('Нажмите Ctrl+V'), null, { timeout: 5000 });
  await p.evaluate(() => {
    const dt = new DataTransfer(); dt.setData('text/plain', '10\t20\n30\t40');
    window.ens.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await p.waitForSelector('.ProseMirror table', { timeout: 5000 });
  await p.context().close();
});
await test('«Вставить»: clipboard.readText() не завершается (Chromium 128) — подсказка «нажмите Ctrl+V»', async () => {
  const p = await page();
  await p.evaluate(() => { navigator.clipboard.readText = () => new Promise(() => {}); });
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('clipboard.paste'));
  await p.waitForFunction(() => document.body.innerText.includes('нажмите Ctrl+V'), null, { timeout: 5000 });
  await p.context().close();
});
// Стиль таблицы: условное форматирование (w:tblStylePr: первая строка, полосы), поля ячеек (w:tblCellMar), как в Word.
await test('импорт docx: стиль таблицы — первая строка, полосы, поля ячеек', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens;
    const enc = (t) => new TextEncoder().encode(t);
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const cell = (t) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
    const row = (a, b) => `<w:tr>${cell(a)}${cell(b)}</w:tr>`;
    const doc = `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body><w:tbl><w:tblPr><w:tblStyle w:val="TS"/><w:tblLook w:val="0420" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>${row('A1', 'B1')}${row('A2', 'B2')}${row('A3', 'B3')}</w:tbl><w:p/></w:body></w:document>`;
    const styles = `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}><w:style w:type="table" w:styleId="TS"><w:name w:val="TS"/><w:tblPr><w:tblCellMar><w:left w:w="200" w:type="dxa"/><w:right w:w="200" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
      '<w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="1F4E79"/></w:tcPr></w:tblStylePr>' +
      '<w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="DDEEFF"/></w:tcPr></w:tblStylePr></w:style></w:styles>';
    const ct = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
    const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    const drels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    const bytes = E.zip({ '[Content_Types].xml': enc(ct), '_rels/.rels': enc(rels), 'word/document.xml': enc(doc), 'word/styles.xml': enc(styles), 'word/_rels/document.xml.rels': enc(drels) });
    const im = E.importDocx(bytes);
    const out = { pad: null, bg: [], bold: [] };
    im.doc.descendants((n) => {
      if (n.type.name === 'table') out.pad = n.attrs.pad;
      if (n.type.name === 'table_cell') { out.bg.push(n.attrs.background); let b = false; n.descendants((x) => { if (x.isText && x.marks.some((m) => m.type.name === 'bold' || m.type.name === 'strong')) b = true; }); out.bold.push(b); }
    });
    return out;
  });
  eq(r.pad, [0, 10, 0, 10], 'поля ячеек из стиля таблицы (200 twips = 10 pt)');
  eq(r.bg, ['#1F4E79', '#1F4E79', '#DDEEFF', '#DDEEFF', null, null], 'заливка: первая строка; первая полоса — первая строка после заголовка; вторая полоса без заливки');
  eq(r.bold, [true, true, false, false, false, false], 'жирный в первой строке');
  await p.context().close();
});
await test('обезличивание: у команды в ленте есть значок', async () => {
  const p = await page();
  await p.click('.tab:has-text("Проверка")');
  const n = await p.evaluate(() => [...document.querySelectorAll('button')].filter((b) => /Обезличить/.test(b.textContent ?? '') && b.querySelector('svg')).length);
  ok(n >= 1, `кнопка «Обезличить» со значком: ${n}`);
  await p.context().close();
});
// Специальная вставка, когда браузер отдаёт буфер сам (clipboard.read() успешен, HTML Excel с x:fmla): таблица с формулами.
await test('специальная вставка: буфер прочитан через clipboard.read() — таблица с формулами из Excel', async () => {
  const p = await page();
  const html = '<table><tr><td x:num="10">10</td><td x:num="20">20</td></tr><tr><td x:num="30">30</td><td x:num="40">40</td></tr><tr><td x:num="40" x:fmla="=SUM(A1:A2)">40</td><td x:num="60" x:fmla="=SUM(B1:B2)">60</td></tr></table>';
  await p.evaluate((h) => {
    navigator.clipboard.read = async () => [{ types: ['text/html', 'text/plain'], getType: async (t) => new Blob([t === 'text/html' ? h : '10\t20\n30\t40\n40\t60'], { type: t }) }];
  }, html);
  await p.evaluate(() => { const E = window.ens; E.loadDoc(E.schema.nodes.doc.create(null, [E.schema.nodes.paragraph.create()]), E.getMeta(), 'n'); });
  await p.click('.ProseMirror');
  await p.keyboard.press('Control+Alt+KeyV');
  await p.waitForSelector('#dialog:not([hidden]) .paste-opts');
  await p.check('#dialog input[value="table"]');
  await p.click('#dialog button.primary');
  await p.waitForSelector('.ProseMirror table', { timeout: 5000 });
  const cells = await p.evaluate(() => { const o = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') o.push([n.textContent, n.attrs.formula]); }); return o; });
  console.log('  ячейки:', JSON.stringify(cells));
  ok(cells.some((c) => c[1]), `формулы сохранились: ${JSON.stringify(cells)}`);
  await p.context().close();
});
await test('вид: «Несколько страниц» — строки длинной таблицы и копии строки заголовка лежат на своих листах', async () => {
  const p = await longPage((s, P) => {
    const cell = (t, h) => s.nodes[h ? 'table_header' : 'table_cell'].create(null, P(t));
    const rows = [s.nodes.table_row.create({ header: true }, [cell('Номер', 1), cell('Наименование', 1)])];
    for (let i = 1; i <= 120; i++) rows.push(s.nodes.table_row.create(null, [cell(String(i)), cell('Строка таблицы ' + i)]));
    return [P('Перед таблицей'), s.nodes.table.create(null, rows), P('После таблицы')];
  });
  await p.click('.tab:has-text("Вид")');
  await p.click('#ribbon [data-command="view.multiPage"]');
  await p.waitForTimeout(800);
  const r = await p.evaluate(() => {
    const papers = [...document.querySelectorAll('.paper')].map((e) => e.getBoundingClientRect());
    const inside = (b) => papers.some((q) => b.left >= q.left - 1 && b.right <= q.right + 1 && b.top >= q.top - 1 && b.bottom <= q.bottom + 1);
    const trs = [...document.querySelectorAll('.ProseMirror tr')];
    const bad = trs.filter((t) => t.textContent.trim() && !inside(t.getBoundingClientRect())).map((t) => t.textContent.slice(0, 20));
    const heads = document.querySelectorAll('.pg-rhead').length;
    const onSecond = trs.filter((t) => { const b = t.getBoundingClientRect(); return b.left > papers[1].left && b.right < papers[1].right && b.top > papers[1].top; }).length;
    return { bad, heads, onSecond, rows: trs.length };
  });
  eq(r.bad, [], 'каждая строка таблицы целиком на каком-то листе');
  ok(r.onSecond > 10, `на втором листе строки таблицы: ${r.onSecond}`);
  ok(r.heads >= 2, `копии строки заголовка на следующих листах: ${r.heads}`);
  await p.context().close();
});
// «Перед текстом»: ручки слева и сверху двигают свой край, противоположный стоит на месте (все 8 ручек).
await test('рисунок «перед текстом»: изменение размера любой из 8 ручек двигает свой край, а не противоположный', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  const setup = () => p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const img = s.nodes.image.create({ src: png, width: 200, height: 140, float: { mode: 'front', hRel: 'page', hOff: 300, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] } });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Строка '), img, s.text(' текста')])]), E.getMeta(), 'img');
  }, PNG);
  const rect = async () => { const b = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox(); return { l: b.x, r: b.x + b.width, t: b.y, b: b.y + b.height }; };
  for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
    await setup();
    await p.waitForTimeout(300);
    const r0 = await rect();
    await p.mouse.click((r0.l + r0.r) / 2, (r0.t + r0.b) / 2);
    await p.waitForSelector('.img-ov:not([hidden]) .img-h-se');
    const hb = await (await p.$(`.img-h-${h}`)).boundingBox();
    const dx = h.includes('w') ? 30 : h.includes('e') ? -30 : 0, dy = h.includes('n') ? 20 : h.includes('s') ? -20 : 0;
    await p.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await p.mouse.down();
    await p.mouse.move(hb.x + hb.width / 2 + dx, hb.y + hb.height / 2 + dy, { steps: 5 });
    await p.mouse.up();
    await p.waitForTimeout(300);
    const r1 = await rect();
    const near = (a, b) => Math.abs(a - b) < 2.5;
    const west = h.includes('w'), east = h.includes('e'), north = h.includes('n'), south = h.includes('s');
    // Свой край сместился, противоположный остался на месте (в ручках по оси, которой нет, обе стороны стоят).
    if (west) ok(near(r1.r, r0.r) && near(r1.l, r0.l + 30), `${h}: левый край сдвинут, правый на месте: ${JSON.stringify([r0, r1])}`);
    if (east) ok(near(r1.l, r0.l) && near(r1.r, r0.r - 30), `${h}: правый край сдвинут, левый на месте: ${JSON.stringify([r0, r1])}`);
    if (north) ok(near(r1.b, r0.b) && near(r1.t, r0.t + 20), `${h}: верхний край сдвинут, нижний на месте: ${JSON.stringify([r0, r1])}`);
    if (south) ok(near(r1.t, r0.t) && near(r1.b, r0.b - 20), `${h}: нижний край сдвинут, верхний на месте: ${JSON.stringify([r0, r1])}`);
  }
  await p.context().close();
});
// Excel на Windows пишет формулы в буфер в стиле R1C1 (x:fmla="=SUM(R[-2]C:R[-1]C)"): они должны стать формулами таблицы.
await test('специальная вставка: формулы Excel в стиле R1C1 (Windows) становятся формулами таблицы', async () => {
  const p = await page();
  const html = '<table><tr><td x:num="10">10</td><td x:num="20">20</td><td x:num="30" x:fmla="=SUM(RC[-2]:RC[-1])">30</td></tr><tr><td x:num="30">30</td><td x:num="40">40</td><td x:num="70" x:fmla="=SUM(RC[-2]:RC[-1])">70</td></tr><tr><td x:num="40" x:fmla="=SUM(R[-2]C:R[-1]C)">40</td><td x:num="60" x:fmla="=SUM(R[-2]C:R[-1]C)">60</td><td x:num="100" x:fmla="=SUM(R[-2]C:R[-1]C)">100</td></tr></table>';
  await p.evaluate((h) => {
    navigator.clipboard.read = async () => [{ types: ['text/html', 'text/plain'], getType: async (t) => new Blob([t === 'text/html' ? h : '10\t20\t30\n30\t40\t70\n40\t60\t100'], { type: t }) }];
  }, html);
  await p.evaluate(() => { const E = window.ens; E.loadDoc(E.schema.nodes.doc.create(null, [E.schema.nodes.paragraph.create()]), E.getMeta(), 'n'); });
  await p.click('.ProseMirror');
  await p.keyboard.press('Control+Alt+KeyV');
  await p.waitForSelector('#dialog:not([hidden]) .paste-opts');
  await p.check('#dialog input[value="table"]');
  await p.click('#dialog button.primary');
  await p.waitForSelector('.ProseMirror table', { timeout: 5000 });
  const cells = await p.evaluate(() => { const o = []; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'table_cell') o.push(n.attrs.formula); }); return o; });
  eq(cells, [null, null, 'SUM(A1:B1)', null, null, 'SUM(A2:B2)', 'SUM(A1:A2)', 'SUM(B1:B2)', 'SUM(C1:C2)'].map((x) => x && '=' + x), 'формулы R1C1 переведены в адреса таблицы');
  await p.context().close();
});
// Поворот и отражение рисунка и фигуры: команды, ручка поворота, курсоры, docx туда и обратно, размер повёрнутого.
await test('рисунок: поворот, отражение, ручка поворота, курсоры, изменение размера повёрнутого, docx', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const img = s.nodes.image.create({ src: png, width: 200, height: 100, float: { mode: 'front', hRel: 'page', hOff: 300, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] } });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Строка '), img, s.text(' текста')])]), E.getMeta(), 'img');
  }, PNG);
  await p.waitForTimeout(300);
  const attrs = () => p.evaluate(() => { let a = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') a = { rot: n.attrs.rot, fh: n.attrs.flipH, fv: n.attrs.flipV, w: n.attrs.width, h: n.attrs.height }; }); return a; });
  const rect = async () => { const b = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox(); return { l: b.x, r: b.x + b.width, t: b.y, b: b.y + b.height, cx: b.x + b.width / 2, cy: b.y + b.height / 2, w: b.width, h: b.height }; };
  const r0 = await rect();
  await p.mouse.click(r0.cx, r0.cy);
  await p.waitForSelector('.img-ov:not([hidden]) .img-rot');
  // Команда: на 90° по часовой, рамка меняет ориентацию, центр на месте.
  await p.evaluate(() => window.ens.run('image.rotateRight'));
  await p.waitForTimeout(300);
  eq((await attrs()).rot, 90, 'угол 90°');
  const r1 = await rect();
  ok(Math.abs(r1.w - r0.h) < 2 && Math.abs(r1.h - r0.w) < 2, `ширина и высота поменялись местами: ${JSON.stringify([r0.w, r0.h, r1.w, r1.h])}`);
  ok(Math.abs(r1.cx - r0.cx) < 2 && Math.abs(r1.cy - r0.cy) < 2, 'центр на месте');
  // Курсор: «север» повёрнутого рисунка смотрит на восток.
  eq(await p.$eval('.img-h-n', (n) => n.style.cursor), 'ew-resize', 'курсор ручки «n» при повороте 90°');
  eq(await p.$eval('.img-h-ne', (n) => n.style.cursor), 'nwse-resize', 'курсор ручки «ne» при повороте 90°');
  // Отражение.
  await p.evaluate(() => window.ens.run('image.flipH'));
  await p.evaluate(() => window.ens.run('image.flipV'));
  await p.waitForTimeout(200);
  const a1 = await attrs();
  eq([a1.fh, a1.fv], [true, true], 'отражения включены');
  await p.evaluate(() => window.ens.run('image.flipV'));
  // Ручка поворота: потянуть вправо от центра = 90°, с Shift шаг 15°.
  await p.evaluate(() => window.ens.run('image.rotateLeft'));
  await p.waitForTimeout(200);
  eq((await attrs()).rot, 0, 'после поворота влево снова 0°');
  const kb = await (await p.$('.img-rot')).boundingBox();
  const c = await rect();
  await p.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
  await p.mouse.down();
  await p.keyboard.down('Shift');
  await p.mouse.move(c.cx + 120, c.cy - 40, { steps: 6 });
  await p.keyboard.up('Shift');
  await p.mouse.up();
  await p.waitForTimeout(300);
  const rr = (await attrs()).rot;
  ok(rr % 15 === 0 && rr > 40 && rr < 90, `ручка поворота с Shift: ${rr}°`);
  // Размер повёрнутого: ручка «e» при повороте 90° смотрит вниз; тянем вниз, верхний край стоит на месте.
  await p.evaluate(() => { const E = window.ens; let at = null; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = [pos, n]; }); E.view.dispatch(E.view.state.tr.setNodeMarkup(at[0], null, { ...at[1].attrs, rot: 90, flipH: false, flipV: false })); });
  await p.waitForTimeout(300);
  { const q = await rect(); await p.mouse.click(q.cx, q.cy); }
  await p.waitForSelector('.img-ov:not([hidden]) .img-h-e');
  const before = await rect();
  const he = await (await p.$('.img-h-e')).boundingBox();
  await p.mouse.move(he.x + he.width / 2, he.y + he.height / 2);
  await p.mouse.down();
  await p.mouse.move(he.x + he.width / 2, he.y + he.height / 2 + 40, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  const after = await rect();
  const a2 = await attrs();
  ok(a2.w > 230, `ширина выросла: ${a2.w}`);
  ok(Math.abs(after.t - before.t) < 3, `верхний край повёрнутого рисунка на месте: ${before.t} и ${after.t}`);
  ok(Math.abs(after.b - (before.b + 40)) < 4, `нижний край ушёл на 40: ${before.b} и ${after.b}`);
  // docx туда и обратно.
  const back = await p.evaluate(() => { const E = window.ens; const b = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'x')); let a = null; b.doc.descendants((n) => { if (n.type.name === 'image') a = { rot: n.attrs.rot, fh: n.attrs.flipH, fv: n.attrs.flipV }; }); return a; });
  eq(back.rot, 90, 'угол в docx сохранился');
  await p.context().close();
});
// Контекстные вкладки ленты (общий код, ADR-024): видны по условию, правее обычных, возврат на прежнюю вкладку.
await test('лента: контекстные вкладки показываются по условию и возвращают прежнюю вкладку', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const { renderRibbon, refreshContextTabs } = window.ens.ribbonApi;
    const tabsEl = document.createElement('div'), bodyEl = document.createElement('div');
    document.body.append(tabsEl, bodyEl);
    const flag = { shape: false, table: false };
    const g = (name) => [{ name, items: [] }];
    const tabs = [
      { id: 'home', label: 'Главная', groups: g('Один') },
      { id: 'fmt', label: 'Формат фигуры', groups: g('Фигура'), context: { color: 'rgb(200, 0, 0)', when: () => flag.shape } },
      { id: 'ins', label: 'Вставка', groups: g('Два') },
      { id: 'tbl', label: 'Работа с таблицами', groups: g('Таблица'), context: { color: 'rgb(0, 120, 0)', when: () => flag.table } },
    ];
    renderRibbon(tabsEl, bodyEl, () => {}, tabs);
    const names = () => [...tabsEl.querySelectorAll('.tab:not([hidden])')].map((b) => b.textContent);
    const act = () => tabsEl.querySelector('.tab.active')?.textContent;
    const out = { start: names() };
    flag.shape = true; refreshContextTabs();
    out.shown = names();
    out.stillHome = act();
    out.color = getComputedStyle(tabsEl.querySelector('.tab.ctx:not([hidden])')).getPropertyValue('--ctx-color').trim();
    out.aria = tabsEl.querySelector('.tab.ctx:not([hidden])').getAttribute('aria-label');
    // Открыть вкладку сразу и перейти на «Вставка», затем контекст пропал: возврат на «Вставка».
    refreshContextTabs('fmt');
    out.activeCtx = act();
    out.body = bodyEl.querySelector('.group-name')?.textContent;
    flag.shape = false; refreshContextTabs();
    out.back = act();
    out.hiddenAgain = names();
    // Две вкладки сразу.
    flag.shape = true; flag.table = true; refreshContextTabs();
    out.both = names();
    tabsEl.remove(); bodyEl.remove();
    return out;
  });
  eq(r.start, ['Файл', 'Главная', 'Вставка'], 'без выделения контекстных вкладок нет');
  eq(r.shown, ['Файл', 'Главная', 'Вставка', 'Формат фигуры'], 'контекстная вкладка появилась правее обычных');
  eq(r.stillHome, 'Главная', 'активная вкладка не переключается сама');
  ok(r.color.includes('200'), `цвет полоски: ${r.color}`);
  eq(r.aria, 'Формат фигуры (контекстная вкладка)', 'подпись для чтения с экрана');
  eq(r.activeCtx, 'Формат фигуры', 'activate открывает вкладку');
  eq(r.body, 'Фигура', 'показаны группы контекстной вкладки');
  eq(r.back, 'Главная', 'после исчезновения контекста возврат на прежнюю вкладку');
  eq(r.hiddenAgain, ['Файл', 'Главная', 'Вставка'], 'контекстная вкладка скрыта');
  eq(r.both, ['Файл', 'Главная', 'Вставка', 'Формат фигуры', 'Работа с таблицами'], 'две контекстные вкладки подряд');
  await p.context().close();
});
// Заставка при запуске (общий каркас splash.ts, логотип ENS-Text: перо пишет «Е»): показывается, закрывается сама, отключается настройкой.
await test('заставка: логотип ENS-Text с пером, закрывается сама, в автоматических проверках без неё, параметр в «Файл»', async () => {
  const p0 = await page();
  eq(await p0.$('.ens-splash'), null, 'в автоматических проверках заставки нет');
  await p0.context().close();
  const p = await page(`http://localhost:${PORT}/?splash=1`);
  await p.waitForSelector('.ens-splash .ens-logo');
  const r = await p.evaluate(() => {
    const l = document.querySelector('.ens-splash .ens-logo');
    return { motion: l.dataset.motion, phase: l.dataset.phase, name: l.querySelector('.ens-logo-name')?.textContent, e: !!l.querySelector('svg .ens-text-e'), pen: !!l.querySelector('svg .ens-text-pen'), anims: document.getAnimations().map((a) => a.animationName).sort() };
  });
  eq([r.motion, r.phase, r.name, r.e, r.pen], ['full', 'start', 'ENS-Text', true, true], 'разметка заставки');
  ok(['ens-logo-text-draw', 'ens-logo-text-pen'].every((n) => r.anims.includes(n)), `штрих и перо анимируются: ${r.anims}`);
  // Закрывается сама, не мешает работе (клики проходят сквозь неё).
  await p.waitForFunction(() => window.__ensSplashDone === true, null, { timeout: 8000 });
  eq(await p.$('.ens-splash'), null, 'после заставки её нет');
  const doneAt = await p.evaluate(() => performance.now());
  ok(doneAt >= 2800, `заставка длится не меньше трёх секунд от начала загрузки: ${Math.round(doneAt)} мс`);
  // Параметр «Показывать заставку при запуске» выключает её.
  await p.evaluate(() => window.ens.run('file.menu'));
  await p.click('.text-backstage [data-go="options"]');
  const cb = await p.waitForSelector('input[data-set="startupSplash"]');
  ok(await cb.isChecked(), 'по умолчанию включено');
  await cb.uncheck();
  eq(await p.evaluate(() => JSON.parse(localStorage.getItem('ens-table.settings') ?? '{}').startupSplash), false, 'настройка сохранена');
  await p.context().close();
});
// Курсоры мыши при работе с рисунком (общий набор app/shared/src/cursors.ts): по ручкам, по углу, при переносе, размере и повороте.
await test('рисунок: курсоры ручек по углу, ручка поворота, курсор на странице во время переноса, размера и поворота', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const img = s.nodes.image.create({ src: png, width: 200, height: 100, float: { mode: 'front', hRel: 'page', hOff: 300, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] } });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Строка '), img, s.text(' текста')])]), E.getMeta(), 'cur');
  }, PNG);
  await p.waitForTimeout(300);
  // Без таймеров: ждём, пока рамка рисунка перестанет двигаться (вёрстка плавающих рисунков идёт асинхронно), и кликаем,
  // повторяя щелчок, пока рамка выделения не появится.
  const rectOf = (sel) => p.evaluate((q) => { const n = document.querySelector(q); if (!n) return null; const r = n.getBoundingClientRect(); return `${r.left},${r.top},${r.width},${r.height}`; }, sel);
  const still = async (sel) => {
    let prev = null, same = 0;
    for (let i = 0; i < 100 && same < 3; i++) {
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const cur = await rectOf(sel);
      same = cur && cur === prev ? same + 1 : 0;
      prev = cur;
    }
  };
  const box = async () => { await still('.ProseMirror img[src^="data:"]'); return (await p.$('.ProseMirror img[src^="data:"]')).boundingBox(); };
  const pick = async (ready) => {
    for (let t = 0; t < 5; t++) {
      const b = await box();
      await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      try { await p.waitForSelector(`.img-ov:not([hidden]) ${ready}`, { timeout: 1500 }); await still('.img-ov:not([hidden]) .img-ov-body'); return b; } catch { /* повторим щелчок */ }
    }
    throw new Error(`рамка выделения не появилась: ${ready}`);
  };
  const cur = (sel) => p.waitForFunction(([q]) => !!document.querySelector(q)?.style.cursor, [sel], { timeout: 3000 }).then(() => p.$eval(sel, (n) => n.style.cursor));
  await pick('.img-rot');
  eq([await cur('.img-h-n'), await cur('.img-h-ne'), await cur('.img-h-e'), await cur('.img-h-se')], ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'], 'курсоры ручек без поворота');
  const rc = await cur('.img-rot');
  ok(rc.includes('url(') && rc.includes('grab'), `ручка поворота: рисунок-курсор с запасным «grab»: ${rc.slice(0, 40)}`);
  // Перенос: на время переноса курсор «move» на всей странице, потом снимается.
  const ob = await (await p.$('.img-ov-body')).boundingBox();
  await p.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2);
  await p.mouse.down();
  await p.mouse.move(ob.x + ob.width / 2 + 30, ob.y + ob.height / 2 + 10, { steps: 4 });
  await p.waitForFunction(() => document.body.style.cursor === 'move', null, { timeout: 3000 }); // во время переноса: move
  await p.mouse.up();
  eq(await p.evaluate(() => document.body.style.cursor), '', 'после переноса курсор снят');
  // Размер: курсор ручки на всей странице, пока тянем.
  await pick('.img-h-se');
  const hb = await (await p.$('.img-h-se')).boundingBox();
  await p.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await p.mouse.down();
  await p.mouse.move(hb.x + hb.width / 2 + 20, hb.y + hb.height / 2 + 12, { steps: 3 });
  await p.waitForFunction(() => document.body.style.cursor === 'nwse-resize', null, { timeout: 3000 }); // во время изменения размера: курсор ручки
  await p.mouse.up();
  eq(await p.evaluate(() => document.body.style.cursor), '', 'после размера курсор снят');
  // Поворот: во время вращения курсор поворота на всей странице.
  await pick('.img-rot');
  const kb = await (await p.$('.img-rot')).boundingBox();
  await p.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
  await p.mouse.down();
  await p.mouse.move(kb.x + kb.width / 2 + 60, kb.y + kb.height / 2 + 30, { steps: 4 });
  await p.waitForFunction(() => document.body.style.cursor.includes('url('), null, { timeout: 3000 });
  const bc = await p.evaluate(() => document.body.style.cursor);
  ok(bc.includes('url(') && bc.includes('grab'), `во время поворота: курсор поворота: ${bc.slice(0, 30)}`);
  await p.mouse.up();
  eq(await p.evaluate(() => document.body.style.cursor), '', 'после поворота курсор снят');
  // Повёрнутый на 90°: «север» смотрит на восток.
  await p.evaluate(() => { const E = window.ens; let at = null; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = [pos, n]; }); E.view.dispatch(E.view.state.tr.setNodeMarkup(at[0], null, { ...at[1].attrs, rot: 90 })); });
  await pick('.img-h-n');
  eq([await cur('.img-h-n'), await cur('.img-h-ne')], ['ew-resize', 'nwse-resize'], 'курсоры ручек при повороте 90°');
  await p.context().close();
});
// «Сохранить как рисунок»: картинка из документа записывается отдельным файлом (в браузере скачивается).
await test('рисунок: «Сохранить как рисунок» скачивает файл с именем по подписи и нужным расширением', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAKAAoDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDkKKKK8U/TD//Z';
  const load = (src, alt) => p.evaluate(({ src, alt }) => {
    const E = window.ens, s = E.schema;
    const img = s.nodes.image.create({ src, width: 120, height: 80, alt });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), img, s.text(' ещё')])]), E.getMeta(), 'sv');
  }, { src, alt });
  const select = async () => {
    await p.waitForFunction(() => [...document.querySelectorAll('.ProseMirror img')].every((i) => i.complete));
    await p.waitForTimeout(500);
    const b = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox();
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await p.waitForSelector('.img-ov:not([hidden])');
  };
  // Имя из атрибута download ссылки: заголовочный браузер без окна отдаёт кириллические имена как «download».
  const save = async () => {
    await p.evaluate(() => {
      window.__dl = null;
      HTMLAnchorElement.prototype.click = function () { const a = this; fetch(a.href).then((r) => r.arrayBuffer()).then((b) => { window.__dl = { name: a.download, bytes: [...new Uint8Array(b)] }; }); };
    });
    await p.evaluate(() => window.ens.run('image.saveAs'));
    await p.waitForSelector('.dialog button.primary:has-text("Сохранить"), #dialog button.primary:has-text("Сохранить")');
    await p.click('button.primary:has-text("Сохранить")');
    await p.waitForFunction(() => window.__dl, null, { timeout: 5000 });
    const r = await p.evaluate(() => window.__dl);
    return { name: r.name, bytes: r.bytes };
  };
  await load(PNG, 'Схема: 1/2?');
  await select();
  const a = await save();
  eq(a.name, 'Схема 1 2.png', 'имя по подписи без запрещённых знаков, расширение png');
  eq([...a.bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'файл начинается с подписи PNG');
  await load(JPG, '');
  await select();
  const b = await save();
  eq(b.name, 'Рисунок.jpg', 'без подписи: «Рисунок», тип по источнику (jpg)');
  eq([...b.bytes.slice(0, 2)], [0xff, 0xd8], 'файл начинается с подписи JPEG');
  // Рисунок не из документа (адрес в сети) не сохраняется, а программа говорит об этом.
  await load('https://example.invalid/a.png', 'Сеть');
  await p.evaluate(() => window.ens.run('image.saveAs'));
  await p.waitForTimeout(200);
  ok((await p.evaluate(() => document.body.innerText)).includes('Сначала выделите рисунок'), 'без выделения: подсказка');
  await p.context().close();
});
// Контекстные вкладки ENS-Text: «Формат рисунка», «Формат фигуры», «Конструктор таблиц» и «Таблица» видны только вместе с объектом.
await test('лента: контекстные вкладки рисунка, фигуры и таблицы появляются с выделением', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  const tabs = () => p.$$eval('#tabs .tab:not([hidden])', (b) => b.map((x) => x.textContent));
  const act = () => p.$eval('#tabs .tab.active', (x) => x.textContent);
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const cell = (t) => s.nodes.table_cell.create(null, s.nodes.paragraph.create(null, s.text(t)));
    const tbl = s.nodes.table.create(null, [s.nodes.table_row.create(null, [cell('А'), cell('Б')])]);
    const pic = s.nodes.image.create({ src: png, width: 120, height: 80, alt: 'Фото' });
    const shp = s.nodes.image.create({ src: png, width: 120, height: 80, alt: 'Фигура: звезда' });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), pic, s.text(' и '), shp]), tbl, s.nodes.paragraph.create(null, s.text('После'))]), E.getMeta(), 'ctx');
  }, PNG);
  await p.waitForTimeout(300);
  const noCtx = await tabs();
  ok(!noCtx.includes('Формат рисунка') && !noCtx.includes('Формат фигуры') && !noCtx.includes('Таблица') && !noCtx.includes('Конструктор таблиц'), `без выделения контекстных вкладок нет: ${noCtx}`);
  // Рисунок: вкладка появляется и открывается сама (была «Главная»).
  const imgs = await p.$$('.ProseMirror img[src^="data:"]');
  const b0 = await imgs[0].boundingBox();
  await p.mouse.click(b0.x + b0.width / 2, b0.y + b0.height / 2);
  await p.waitForTimeout(200);
  let t = await tabs();
  ok(t.includes('Формат рисунка') && !t.includes('Формат фигуры'), `рисунок: ${t}`);
  eq(await act(), 'Формат рисунка', 'вкладка рисунка открылась сама');
  const b1 = await imgs[1].boundingBox();
  await p.mouse.click(b1.x + b1.width / 2, b1.y + b1.height / 2);
  await p.waitForTimeout(200);
  t = await tabs();
  ok(t.includes('Формат фигуры') && !t.includes('Формат рисунка'), `фигура: ${t}`);
  // Таблица: курсор в ячейке.
  await p.evaluate(() => { const E = window.ens; let at = 0; E.view.state.doc.descendants((n, pos) => { if (!at && n.type.name === 'table_cell') at = pos + 2; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, at))); });
  await p.waitForTimeout(200);
  t = await tabs();
  ok(t.includes('Таблица') && t.includes('Конструктор таблиц') && !t.includes('Формат фигуры'), `таблица: ${t}`);
  // Вне таблицы: вкладки пропали, активна обычная.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1))); });
  await p.waitForTimeout(200);
  t = await tabs();
  ok(!t.includes('Таблица') && !t.includes('Конструктор таблиц'), `вне таблицы: ${t}`);
  eq(await act(), 'Главная', 'возврат на «Главная»');
  await p.context().close();
});
// Формат фигуры: заливка, прозрачность, контур, тень, свечение, текст; картинка перерисовывается, свойства живут в docx.
await test('фигура: «Формат фигуры» меняет заливку, контур и эффекты, свойства сохраняются в docx', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('insert.shape'));
  await p.waitForSelector('.graphics-dialog .gfx-grid button');
  await p.click('.graphics-dialog .gfx-grid button[title="Овал"]');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
  const info = () => p.evaluate(() => { let a = null; window.ens.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') a = { pos, shape: n.attrs.shape, alt: n.attrs.alt, src: n.attrs.src.length, float: n.attrs.float?.mode, w: n.attrs.width, h: n.attrs.height }; }); return a; });
  const a0 = await info();
  eq([a0.shape.kind, a0.shape.fill.toLowerCase(), a0.shape.shadow, a0.float], ['ellipse', '#4472c4', false, 'front'], 'при вставке свойства запомнены');
  // Без выделения фигуры: подсказка.
  await p.evaluate(() => window.ens.run('shape.format'));
  await p.waitForTimeout(150);
  ok((await p.evaluate(() => document.body.innerText)).includes('Выделите фигуру'), 'без выделения: подсказка');
  // Выделяем фигуру и открываем окно.
  await p.evaluate((pos) => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, pos))); }, a0.pos);
  await p.evaluate(() => window.ens.run('shape.format'));
  await p.waitForSelector('.graphics-dialog input[aria-label="Тень"]');
  await p.fill('.graphics-dialog input[aria-label="Заливка"]', '#c00000');
  await p.fill('.graphics-dialog input[aria-label="Контур"]', '#00aa00');
  await p.fill('.graphics-dialog input[aria-label="Толщина контура, px"]', '4');
  await p.fill('.graphics-dialog [aria-label="Текст фигуры"]', 'Стоп');
  await p.check('.graphics-dialog input[aria-label="Тень"]');
  await p.check('.graphics-dialog input[aria-label="Свечение"]');
  ok(await p.$('.graphics-dialog .gfx-preview svg filter'), 'в предпросмотре есть фильтры тени и свечения');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction((len) => { let s = 0; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') s = n.attrs.src.length; }); return s !== len; }, a0.src);
  const a1 = await info();
  eq([a1.shape.fill.toLowerCase(), a1.shape.line, a1.shape.lineW, a1.shape.shadow, a1.shape.glow, a1.shape.text], ['#c00000', '#00aa00', 4, true, true, 'Стоп'], 'новые свойства');
  eq([a1.w, a1.h, a1.float], [a0.w, a0.h, 'front'], 'размер и положение сохранились');
  ok(a1.alt.includes('Стоп'), `подпись обновилась: ${a1.alt}`);
  // Отражение и сглаживание краёв: в предпросмотре появляются маска и фильтр.
  await p.evaluate(() => window.ens.run('shape.format'));
  await p.waitForSelector('.graphics-dialog input[aria-label="Отражение"]');
  await p.check('.graphics-dialog input[aria-label="Отражение"]');
  await p.check('.graphics-dialog input[aria-label="Сглаживание краёв"]');
  ok(await p.$('.graphics-dialog .gfx-preview svg mask'), 'в предпросмотре маска отражения');
  ok(await p.$('.graphics-dialog .gfx-preview svg filter#fx-soft'), 'в предпросмотре фильтр сглаживания краёв');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let v = false; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') v = n.attrs.shape.reflection && n.attrs.shape.soft; }); return v; });
  // Без заливки и прозрачность.
  await p.evaluate(() => window.ens.run('shape.format'));
  await p.waitForSelector('.graphics-dialog input[aria-label="Без заливки"]');
  await p.check('.graphics-dialog input[aria-label="Без заливки"]');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let v = false; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') v = n.attrs.shape.noFill; }); return v; });
  // docx туда и обратно: свойства фигуры возвращаются, в файле расширение с понятным пространством имён.
  const back = await p.evaluate(() => {
    const E = window.ens;
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const xml = new TextDecoder().decode(E.unzip(bytes)['word/document.xml']);
    const r = E.importDocx(bytes); let sh = null; r.doc.descendants((n) => { if (n.type.name === 'image') sh = n.attrs.shape; });
    return { ext: xml.includes('urn:ens-office:text:shape'), sh };
  });
  ok(back.ext, 'в docx есть расширение свойств фигуры');
  eq([back.sh.kind, back.sh.noFill, back.sh.shadow, back.sh.text, back.sh.reflection, back.sh.soft], ['ellipse', true, true, 'Стоп', true, true], 'после «сохранить, открыть» свойства на месте');
  await p.context().close();
});
// Эффекты обычного рисунка: яркость, контраст, обрезка по фигуре, рамка, тень, свечение, сглаживание, отражение; исходник хранится.
await test('рисунок: «Эффекты рисунка» перерисовывают картинку из исходной, сброс возвращает исходную, docx хранит и то и другое', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const img = s.nodes.image.create({ src: png, width: 160, height: 100, alt: 'Фото' });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), img, s.text(' ещё')])]), E.getMeta(), 'fx');
  }, PNG);
  await p.waitForTimeout(300);
  const info = () => p.evaluate(() => { let a = null; window.ens.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') a = { pos, fx: n.attrs.fx, same: n.attrs.src === n.attrs.orig, hasOrig: !!n.attrs.orig, srcLen: n.attrs.src.length, w: n.attrs.width, h: n.attrs.height }; }); return a; });
  const sel = async () => { const b = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await p.waitForSelector('.img-ov:not([hidden])'); };
  await p.evaluate(() => window.ens.run('image.effects'));
  await p.waitForTimeout(150);
  ok((await p.evaluate(() => document.body.innerText)).includes('Выделите рисунок'), 'без выделения: подсказка');
  await sel();
  const a0 = await info();
  eq(a0.fx, null, 'эффектов нет');
  await p.evaluate(() => window.ens.run('image.effects'));
  await p.waitForSelector('.graphics-dialog input[aria-label="Рамка"]');
  await p.fill('.graphics-dialog input[aria-label="Яркость"]', '30');
  await p.selectOption('.graphics-dialog select[aria-label="Обрезка по фигуре"]', 'ellipse');
  await p.check('.graphics-dialog input[aria-label="Рамка"]');
  await p.check('.graphics-dialog input[aria-label="Тень"]');
  await p.check('.graphics-dialog input[aria-label="Отражение"]');
  ok(await p.$('.graphics-dialog .gfx-preview svg clipPath'), 'в предпросмотре есть обрезка по фигуре');
  ok(await p.$('.graphics-dialog .gfx-preview svg filter#im-bc'), 'в предпросмотре есть фильтр яркости и контраста');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let v = false; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') v = !!n.attrs.fx; }); return v; });
  const a1 = await info();
  eq([a1.fx.clip, a1.fx.bright, a1.fx.border, a1.fx.shadow, a1.fx.reflection], ['ellipse', 30, true, true, true], 'эффекты записаны');
  ok(a1.hasOrig && !a1.same, 'исходная картинка сохранена, в src готовая');
  eq([a1.w, a1.h], [a0.w, a0.h], 'размер не изменился');
  // docx туда и обратно: готовый рисунок в файле и исходник с эффектами в расширении.
  const back = await p.evaluate(() => {
    const E = window.ens; const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'x');
    const r = E.importDocx(bytes); let a = null; r.doc.descendants((n) => { if (n.type.name === 'image') a = { fx: n.attrs.fx, hasOrig: !!n.attrs.orig }; });
    return a;
  });
  eq([back.fx?.clip, back.fx?.bright, back.hasOrig], ['ellipse', 30, true], 'после «сохранить, открыть» эффекты и исходник на месте');
  // Сброс возвращает исходную картинку.
  await p.evaluate((pos) => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, pos))); }, a1.pos);
  await p.evaluate(() => window.ens.run('image.effects'));
  await p.waitForSelector('.graphics-dialog input[aria-label="Рамка"]');
  await p.click('.graphics-dialog button:has-text("Сбросить")');
  await p.waitForFunction(() => { let v = true; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') v = !!n.attrs.fx; }); return !v; });
  const a2 = await info();
  eq([a2.fx, a2.hasOrig], [null, false], 'после сброса эффектов и исходника нет');
  await p.context().close();
});
// Правка диаграммы и схемы после вставки: данные хранятся в рисунке, окно открывается с ними, рисунок перерисовывается.
await test('диаграмма и схема: «Изменить данные» открывает окно с исходными данными и перерисовывает рисунок, данные живут в docx', async () => {
  const p = await page();
  const info = () => p.evaluate(() => { let a = null; window.ens.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') a = { pos, d: n.attrs.diagram, alt: n.attrs.alt, src: n.attrs.src.length, w: n.attrs.width, h: n.attrs.height, mode: n.attrs.float?.mode ?? null }; }); return a; });
  const selectIt = (pos) => p.evaluate((pos) => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, pos))); }, pos);
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('insert.chart'));
  await p.waitForSelector('.graphics-dialog textarea[aria-label="Данные"]');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
  const a0 = await info();
  eq([a0.d.type, a0.d.kind], ['chart', 'bar'], 'данные диаграммы запомнены при вставке');
  ok(a0.d.text.includes('План') && a0.d.text.includes('131'), `в данных есть значения: ${a0.d.text.slice(0, 40)}`);
  // Без выделения: подсказка.
  await p.evaluate((pos) => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 1))); }, a0.pos);
  await p.evaluate(() => window.ens.run('diagram.edit'));
  await p.waitForTimeout(150);
  ok((await p.evaluate(() => document.body.innerText)).includes('Выделите диаграмму или схему'), 'без выделения: подсказка');
  // Правка: окно открывается с данными, меняем вид, название и число.
  await selectIt(a0.pos);
  await p.evaluate(() => window.ens.run('diagram.edit'));
  await p.waitForSelector('.graphics-dialog textarea[aria-label="Данные"]');
  eq(await p.$eval('.graphics-dialog textarea[aria-label="Данные"]', (t) => t.value.includes('131')), true, 'окно открыто с исходными данными');
  eq(await p.$eval('.graphics-dialog h2', (h) => h.textContent), 'Изменить диаграмму', 'заголовок окна правки');
  await p.selectOption('.graphics-dialog select[aria-label="Вид диаграммы"]', 'line');
  await p.fill('.graphics-dialog input[aria-label="Название диаграммы"]', 'Новый заголовок');
  await p.fill('.graphics-dialog textarea[aria-label="Данные"]', 'Квартал; План\nI; 10\nII; 20\nIII; 30');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction((len) => { let s = 0; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') s = n.attrs.src.length; }); return s !== len; }, a0.src);
  const a1 = await info();
  eq([a1.d.kind, a1.d.title], ['line', 'Новый заголовок'], 'новые вид и название');
  ok(a1.alt.includes('Новый заголовок') && a1.alt.includes('30'), `подпись обновилась: ${a1.alt.slice(0, 60)}`);
  eq([a1.pos, a1.w, a1.h], [a0.pos, a0.w, a0.h], 'место и размер сохранились');
  // docx туда и обратно.
  const back = await p.evaluate(() => { const E = window.ens; const r = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'x')); let d = null; r.doc.descendants((n) => { if (n.type.name === 'image') d = n.attrs.diagram; }); return d; });
  eq([back?.type, back?.kind, back?.title], ['chart', 'line', 'Новый заголовок'], 'данные диаграммы после «сохранить, открыть»');
  // Схема.
  await p.evaluate(() => { const E = window.ens, s = E.schema; E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create()]), E.getMeta(), 'sc'); });
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('insert.scheme'));
  await p.waitForSelector('.graphics-dialog textarea[aria-label="Пункты схемы"]');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
  const s0 = await info();
  eq([s0.d.type, s0.d.kind], ['scheme', 'process'], 'данные схемы запомнены');
  await selectIt(s0.pos);
  await p.evaluate(() => window.ens.run('diagram.edit'));
  await p.waitForSelector('.graphics-dialog textarea[aria-label="Пункты схемы"]');
  await p.fill('.graphics-dialog textarea[aria-label="Пункты схемы"]', 'Один\nДва\nТри\nЧетыре\nПять');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let v = ''; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') v = n.attrs.diagram.text; }); return v.includes('Пять'); });
  const s1 = await info();
  ok(s1.alt.includes('Пять'), `подпись схемы обновилась: ${s1.alt.slice(0, 50)}`);
  await p.context().close();
});
// Большой документ: окно «Открываю документ» на время раскладки страниц; «Открыть без страниц» оставляет документ без разбивки, кнопка включает её.
await test('большой документ: окно раскладки, отмена открывает без страниц, кнопка включает разбивку', async () => {
  const p = await page();
  const load = () => p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const paras = [];
    for (let i = 0; i < 4500; i++) paras.push(s.nodes.paragraph.create(null, s.text(`Абзац ${i}: достаточно длинный текст, чтобы занимать строку и набирать страницы документа.`)));
    E.loadDoc(s.nodes.doc.create(null, paras), E.getMeta(), 'big');
  });
  await load();
  await p.waitForSelector('.ens-busy .ens-busy-box', { timeout: 5000 });
  eq(await p.$eval('.ens-busy h2', (h) => h.textContent), 'Открываю документ', 'окно появилось');
  await p.click('.ens-busy [data-f="cancel"]');
  await p.waitForFunction(() => !document.querySelector('.ens-busy'), null, { timeout: 60000 });
  const txt = await p.$eval('#notice, .notice', (n) => n.textContent).catch(() => '');
  ok(txt.includes('разбивка на страницы отключена'), `плашка об отключении: ${txt}`);
  const pages = await p.evaluate(() => window.ens.pageCount());
  ok(pages <= 2, `без разбивки страниц нет: ${pages}`);
  // Включение разбивки: окно снова появляется и закрывается само, когда расчёт сошёлся.
  await p.click('text=Разбить на страницы');
  await p.waitForSelector('.ens-busy', { timeout: 5000 });
  await p.waitForFunction(() => !document.querySelector('.ens-busy'), null, { timeout: 120000 });
  const after = await p.evaluate(() => window.ens.pageCount());
  ok(after > 20, `страницы появились: ${after}`);
  await p.context().close();
});
// Режим обрезки не «залипает»: Esc и Enter выходят из него, снятие выделения и выбор другого рисунка тоже.
await test('рисунок: режим обрезки сбрасывается (Esc, Enter, снятие выделения, другой рисунок)', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const mk = (alt, h) => s.nodes.image.create({ src: png, width: 80, height: 60, alt, float: { mode: 'front', hRel: 'page', hOff: h, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] } });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), mk('A', 100), mk('B', 300)]), s.nodes.paragraph.create(null, s.text('Второй абзац'))]), E.getMeta(), 'crop');
  }, PNG);
  await p.waitForTimeout(300);
  const select = (i) => p.evaluate((n) => { const E = window.ens; let k = 0, at = -1; E.view.state.doc.descendants((x, pos) => { if (x.type.name === 'image' && k++ === n) at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at))); E.view.focus(); }, i);
  const crop = () => p.$eval('.img-ov', (o) => !o.hidden && o.classList.contains('crop'));
  await select(0);
  await p.evaluate(() => window.ens.run('image.crop'));
  eq(await crop(), true, 'обрезка включена');
  await p.keyboard.press('Escape');
  eq(await crop(), false, 'Esc выключает обрезку');
  await p.evaluate(() => window.ens.run('image.crop'));
  await p.keyboard.press('Enter');
  eq(await crop(), false, 'Enter выключает обрезку');
  await p.evaluate(() => window.ens.run('image.crop'));
  await select(1);
  await p.waitForTimeout(100);
  eq(await crop(), false, 'другой рисунок без обрезки');
  await select(0);
  await p.evaluate(() => window.ens.run('image.crop'));
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 2))); });
  await select(0);
  await p.waitForTimeout(100);
  eq(await crop(), false, 'после снятия выделения и повторного выбора обрезки нет');
  eq(await p.evaluate(() => window.ens.isCropMode?.() ?? false), false, 'режим выключен');
});
// «Несколько страниц»: Enter посреди документа не уносит строку ввода к краю экрана, страницы не прыгают.
await test('несколько страниц: Enter в середине документа держит курсор на месте экрана', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const paras = [];
    for (let i = 0; i < 400; i++) paras.push(s.nodes.paragraph.create(null, s.text(`Абзац ${i}: ` + 'текст '.repeat(25))));
    E.loadDoc(s.nodes.doc.create(null, paras), E.getMeta(), 'multi');
    E.run('view.multiPage');
  });
  // Ждём, пока число страниц перестанет меняться.
  let last = -1, same = 0;
  for (let i = 0; i < 80 && same < 4; i++) { await p.waitForTimeout(500); const n = await p.evaluate(() => window.ens.pageCount()); same = n === last ? same + 1 : 0; last = n; }
  ok(last > 10, `страниц в документе: ${last}`);
  const caret = () => p.evaluate(() => { const E = window.ens; const c = E.view.coordsAtPos(E.view.state.selection.from); const d = document.getElementById('desk'); const r = d.getBoundingClientRect(); return { y: Math.round(c.top - r.top), top: Math.round(d.scrollTop), h: Math.round(r.height) }; });
  await p.evaluate(() => { const E = window.ens; let at = 0; E.view.state.doc.forEach((n, off, i) => { if (i === 200) at = off + 40; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, at)).scrollIntoView()); E.view.focus(); });
  await p.waitForTimeout(600);
  const a = await caret();
  ok(a.y >= 0 && a.y <= a.h, `курсор виден после перехода: ${a.y} из ${a.h}`);
  for (let k = 0; k < 3; k++) {
    await p.keyboard.press('Enter');
    await p.waitForTimeout(800);
  }
  const b = await caret();
  ok(Math.abs(b.top - a.top) < 300, `окно не прыгнуло: прокрутка ${a.top} → ${b.top}`);
  ok(b.y >= 0 && b.y <= b.h, `курсор остался на экране: ${b.y} из ${b.h}`);
  ok(Math.abs(b.y - a.y) < 150, `курсор почти на месте экрана: ${a.y} → ${b.y}`);
  await p.context().close();
});
// Заставка видна ещё до загрузки скриптов: она лежит прямо в index.html.
await test('заставка: рисуется из index.html до загрузки скриптов', async () => {
  const html = await (await fetch(`http://localhost:${PORT}/`)).text();
  ok(html.includes('id="ens-early"'), 'в index.html есть ранняя заставка');
  ok(html.indexOf('id="ens-early"') < html.indexOf('src="/src/main'), 'заставка стоит раньше скриптов');
});
// Выравнивание рисунка на странице значками (как выравнивание текста на «Главной»), вместо раскрывающегося списка.
await test('рисунок: выравнивание на странице значками на вкладке «Формат рисунка»', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const pic = s.nodes.image.create({ src: png, width: 80, height: 60, alt: 'A', float: { mode: 'front', hRel: 'page', hOff: 100, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] } });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), pic]), s.nodes.paragraph.create(null, s.text('Второй абзац'))]), E.getMeta(), 'al');
  }, PNG);
  await p.waitForTimeout(300);
  await p.evaluate(() => { const E = window.ens; let at = -1; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at))); E.view.focus(); });
  await p.waitForSelector('#tabs .tab:has-text("Формат рисунка")');
  await p.click('#tabs .tab:has-text("Формат рисунка")');
  const fl = () => p.evaluate(() => { let f = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') f = n.attrs.float; }); return [f.hAlign, f.vAlign]; });
  ok(!(await p.$('#ribbon select[data-command="image.align"]')), 'раскрывающегося списка выравнивания нет');
  await p.click('#ribbon [data-command="image.alignCenter"]');
  eq((await fl())[0], 'center', 'по центру страницы');
  await p.click('#ribbon [data-command="image.alignRight"]');
  eq((await fl())[0], 'right', 'по правому краю');
  await p.click('#ribbon [data-command="image.alignLeft"]');
  eq((await fl())[0], 'left', 'по левому краю');
  await p.click('#ribbon [data-command="image.alignMiddle"]');
  eq((await fl())[1], 'center', 'посередине по высоте');
  await p.click('#ribbon [data-command="image.alignBottom"]');
  eq((await fl())[1], 'bottom', 'внизу');
  await p.click('#ribbon [data-command="image.alignTop"]');
  eq((await fl())[1], 'top', 'вверху');
  await p.click('#ribbon [data-command="image.alignWidth"]');
  const w = await p.evaluate(() => { let w = 0; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') w = n.attrs.width; }); return w; });
  ok(w > 300, `по ширине текста: ${w}`);
});
// Стрелки двигают выделенный плавающий рисунок (1 px, Ctrl 0,25, Shift 10), текстовый курсор не появляется.
await test('рисунок: стрелки двигают выделенный плавающий рисунок, а не ставят текстовый курсор', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const float = { mode: 'front', hRel: 'page', hOff: 100, hAlign: null, vRel: 'page', vOff: 100, vAlign: null, dist: [0, 0, 8, 8] };
    const pic = s.nodes.image.create({ src: png, width: 80, height: 60, alt: 'Фото', float });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), pic]), s.nodes.paragraph.create(null, s.text('Второй абзац'))]), E.getMeta(), 'arrows');
  }, PNG);
  await p.waitForTimeout(300);
  const sel = () => p.evaluate(() => { const E = window.ens; const s = E.view.state.selection; return { node: s instanceof E.pm.NodeSelection, h: s.node?.attrs.float?.hOff, v: s.node?.attrs.float?.vOff }; });
  await p.evaluate(() => { const E = window.ens; let at = -1; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at))); E.view.focus(); });
  await p.keyboard.press('ArrowRight');
  let r = await sel();
  eq([r.node, r.h, r.v], [true, 101, 100], 'ArrowRight: +1 px, выделение осталось на рисунке');
  await p.keyboard.press('Shift+ArrowDown');
  r = await sel();
  eq([r.node, r.h, r.v], [true, 101, 110], 'Shift+ArrowDown: +10 px');
  await p.keyboard.press('Control+ArrowLeft');
  r = await sel();
  eq([r.node, r.h, r.v], [true, 100.75, 110], 'Ctrl+ArrowLeft: −0,25 px');
  await p.keyboard.press('ArrowUp');
  r = await sel();
  eq([r.node, r.h, r.v], [true, 100.75, 109], 'ArrowUp: −1 px');
});
// Повёрнутый плавающий рисунок после перетаскивания остаётся там, где его отпустили (смещение считается по рамке, а не по описанному прямоугольнику).
await test('рисунок: повёрнутый объект не съезжает при перетаскивании', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const float = { mode: 'front', hRel: 'page', hOff: 200, hAlign: null, vRel: 'page', vOff: 200, vAlign: null, dist: [0, 0, 8, 8] };
    const pic = s.nodes.image.create({ src: png, width: 200, height: 60, alt: 'Фото', float, rot: 45 });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), pic]), s.nodes.paragraph.create(null, s.text('Второй абзац'))]), E.getMeta(), 'rot');
  }, PNG);
  await p.waitForTimeout(300);
  await p.evaluate(() => { const E = window.ens; let at = -1; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at))); E.view.focus(); });
  await p.waitForSelector('.img-ov:not([hidden]) .img-ov-body');
  const centre = () => p.$eval('.ProseMirror img', (i) => { const r = i.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const c0 = await centre();
  const b = await p.$eval('.img-ov-body', (n) => { const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await p.mouse.move(b.x, b.y);
  await p.mouse.down();
  await p.mouse.move(b.x + 20, b.y + 15, { steps: 4 });
  await p.mouse.move(b.x + 40, b.y + 30, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  const c1 = await centre();
  ok(Math.abs(c1.x - c0.x - 40) <= 2 && Math.abs(c1.y - c0.y - 30) <= 2, `центр сместился на (${c1.x - c0.x}, ${c1.y - c0.y}), ждали (40, 30)`);
});
// Нажатие на другой плавающий рисунок при выделенном первом: выделяется и двигается именно он, копий не появляется.
await test('рисунок: перетаскивание второго плавающего рисунка при выделенном первом двигает именно второй', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const fl = (h) => ({ mode: 'front', hRel: 'page', hOff: h, hAlign: null, vRel: 'page', vOff: 300, vAlign: null, dist: [0, 0, 8, 8] });
    const a = s.nodes.image.create({ src: png, width: 80, height: 60, alt: 'A', float: fl(100) });
    const b = s.nodes.image.create({ src: png, width: 80, height: 60, alt: 'B', float: fl(300) });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), a, b]), s.nodes.paragraph.create(null, s.text('Второй абзац'))]), E.getMeta(), 'two');
  }, PNG);
  await p.waitForTimeout(300);
  await p.evaluate(() => { const E = window.ens; let at = -1; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image' && at < 0) at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at))); E.view.focus(); });
  const rects = () => p.$$eval('.ProseMirror img[alt="A"], .ProseMirror img[alt="B"]', (l) => l.map((i) => { const r = i.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }));
  const r0 = await rects();
  eq(r0.length, 2, 'два рисунка');
  const bx = r0[1].x + r0[1].w / 2, by = r0[1].y + r0[1].h / 2;
  await p.mouse.move(bx, by);
  await p.mouse.down();
  await p.mouse.move(bx + 25, by + 20, { steps: 4 });
  await p.mouse.move(bx + 50, by + 40, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  const r1 = await rects();
  eq(r1.length, 2, 'копий не появилось');
  ok(Math.abs(r1[1].x - r0[1].x - 50) <= 2 && Math.abs(r1[1].y - r0[1].y - 40) <= 2, `второй сдвинулся на (${r1[1].x - r0[1].x}, ${r1[1].y - r0[1].y})`);
  ok(Math.abs(r1[0].x - r0[0].x) <= 1 && Math.abs(r1[0].y - r0[0].y) <= 1, 'первый остался на месте');
  await p.context().close();
});
// Рисунок в строке текста переносится своей мышью: призрак в текущем размере, место вставки, без копии от браузера.
await test('рисунок: рисунок в строке переносится своей мышью в другой абзац, копии нет', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const pic = s.nodes.image.create({ src: png, width: 60, height: 40, alt: 'A' });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Первый '), pic, s.text(' абзац')]), s.nodes.paragraph.create(null, s.text('Второй абзац с текстом для переноса рисунка')), s.nodes.paragraph.create(null, s.text('Третий'))]), E.getMeta(), 'inl');
  }, PNG);
  await p.waitForTimeout(300);
  const where = () => p.evaluate(() => { const E = window.ens; const out = []; E.view.state.doc.forEach((n, o, i) => n.descendants((c) => { if (c.type.name === 'image') out.push(i); })); return out; });
  eq(await where(), [0], 'исходно в первом абзаце');
  const r = await p.$eval('.ProseMirror img[alt="A"]', (i) => { const b = i.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  const t = await p.$eval('.ProseMirror p:nth-child(2)', (n) => { const b = n.getBoundingClientRect(); return { x: b.left + 60, y: b.top + b.height / 2 }; });
  await p.mouse.move(r.x, r.y);
  await p.mouse.down();
  await p.mouse.move((r.x + t.x) / 2, (r.y + t.y) / 2, { steps: 4 });
  await p.mouse.move(t.x, t.y, { steps: 4 });
  ok(await p.$$eval('body > img', (l) => l.length) === 1, 'призрак виден во время переноса');
  await p.mouse.up();
  await p.waitForTimeout(200);
  eq(await where(), [1], 'рисунок переехал во второй абзац, копий нет');
  eq(await p.$$eval('body > img', (l) => l.length), 0, 'призрак убран');
});
// Перенесённый рисунок привязывается к ближайшему абзацу (vRel paragraph) и едет вместе с ним; в docx — wp:anchor relativeFrom paragraph.
await test('рисунок: после переноса привязан к ближайшему абзацу и едет с ним при сдвиге текста', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const paras = [];
    for (let i = 0; i < 8; i++) paras.push(s.nodes.paragraph.create(null, i === 0 ? [s.text('Первый абзац '), s.nodes.image.create({ src: png, width: 80, height: 60, alt: 'A', float: { mode: 'front', hRel: 'page', hOff: 150, hAlign: null, vRel: 'page', vOff: 150, vAlign: null, dist: [0, 0, 8, 8] } })] : s.text(`Абзац ${i}: ` + 'текст '.repeat(30))));
    E.loadDoc(s.nodes.doc.create(null, paras), E.getMeta(), 'anchor');
  }, PNG);
  await p.waitForTimeout(300);
  await p.evaluate(() => { const E = window.ens; let at = -1; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image' && at < 0) at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at))); E.view.focus(); });
  await p.waitForSelector('.img-ov:not([hidden]) .img-ov-body');
  const b = await p.$eval('.img-ov-body', (n) => { const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await p.mouse.move(b.x, b.y);
  await p.mouse.down();
  await p.mouse.move(b.x + 20, b.y + 150, { steps: 5 });
  await p.mouse.move(b.x + 40, b.y + 300, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  const info = () => p.evaluate(() => {
    const E = window.ens; let f = null, para = -1, idx = -1;
    E.view.state.doc.forEach((n, off, i) => n.descendants((c) => { if (c.type.name === 'image') { f = c.attrs.float; para = off; idx = i; } }));
    const top = document.querySelector('.ProseMirror img[alt="A"]').getBoundingClientRect().top;
    return { f, idx, top };
  });
  const a = await info();
  eq(a.f.vRel, 'paragraph', 'привязка к абзацу');
  ok(a.idx > 0, `рисунок переехал в другой абзац: ${a.idx}`);
  // Текст сдвинули: пустые абзацы над рисунком — рисунок едет вместе с абзацем.
  await p.evaluate(() => { const E = window.ens, s = E.schema; const tr = E.view.state.tr; for (let i = 0; i < 3; i++) tr.insert(1, s.nodes.paragraph.create(null, s.text('Вставка '.repeat(8)))); E.view.dispatch(tr); });
  await p.waitForTimeout(500);
  const c = await info();
  ok(c.top - a.top >= 40, `рисунок сдвинулся вместе с текстом: ${c.top - a.top}`);
});
// Скругление углов рисунка: ползунок и число в окне, вид сразу, запись в docx как roundRect и чтение обратно.
await test('рисунок: скругление углов окном, docx хранит roundRect и читает обратно', async () => {
  const p = await page();
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
  await p.evaluate((png) => {
    const E = window.ens, s = E.schema;
    const pic = s.nodes.image.create({ src: png, width: 100, height: 60, alt: 'A' });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), pic]), s.nodes.paragraph.create(null, s.text('Второй абзац'))]), E.getMeta(), 'rad');
  }, PNG);
  await p.waitForTimeout(300);
  await p.evaluate(() => { const E = window.ens; let at = -1; E.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos; }); E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, at))); E.view.focus(); });
  await p.evaluate(() => window.ens.run('image.radius'));
  await p.waitForSelector('input[type=range][aria-label="Скругление углов, %"]');
  await p.$eval('input[type=range][aria-label="Скругление углов, %"]', (r) => { r.value = '25'; r.dispatchEvent(new Event('input', { bubbles: true })); });
  eq(await p.$eval('input[type=number][aria-label="Скругление углов, %"]', (n) => n.value), '25', 'число следует за ползунком');
  eq(await p.$eval('.ProseMirror img[alt="A"]', (i) => i.style.borderRadius), '15px', 'вид сразу: 25 % от меньшей стороны (60 px)');
  await p.click('button:has-text("Применить")');
  await p.waitForTimeout(200);
  const res = await p.evaluate(() => {
    const E = window.ens;
    const bytes = E.exportDocx(E.view.state.doc, E.getMeta(), 'rad');
    const back = E.importDocx(bytes);
    let r = null, r0 = null;
    E.view.state.doc.descendants((n) => { if (n.type.name === 'image') r0 = n.attrs.radius; });
    back.doc.descendants((n) => { if (n.type.name === 'image') r = n.attrs.radius; });
    return { r0, r };
  });
  eq([res.r0, res.r], [25, 25], 'радиус в документе и после круга docx');
});
// «Формат фигуры»: цвет, размер, начертание, выравнивание, список и длинный текст с переносом по словам.
await test('фигура: оформление текста внутри (цвет, размер, Ж К Ч, выравнивание, список, перенос длинного текста)', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('insert.shape'));
  await p.waitForSelector('.graphics-dialog .gfx-grid button');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
  const pos = await p.evaluate(() => { let at = -1; window.ens.view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos; }); return at; });
  await p.evaluate((pos) => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.NodeSelection.create(E.view.state.doc, pos))); }, pos);
  await p.evaluate(() => window.ens.run('shape.format'));
  await p.waitForSelector('.graphics-dialog [aria-label="Текст фигуры"]');
  await p.fill('.graphics-dialog [aria-label="Текст фигуры"]', 'Первый абзац с длинным текстом, который должен переноситься по словам внутри фигуры\nВторой абзац');
  await p.uncheck('.graphics-dialog input[aria-label="Цвет текста: автоматически"]');
  await p.fill('.graphics-dialog input[aria-label="Цвет текста"]', '#ff0000');
  await p.fill('.graphics-dialog input[aria-label^="Размер текста"]', '12');
  await p.check('.graphics-dialog input[aria-label="Полужирный"]');
  await p.check('.graphics-dialog input[aria-label="Курсив"]');
  await p.check('.graphics-dialog input[aria-label="Подчёркнутый"]');
  await p.selectOption('.graphics-dialog select[aria-label="Выравнивание текста"]', 'left');
  await p.selectOption('.graphics-dialog select[aria-label="Положение текста по вертикали"]', 'top');
  await p.selectOption('.graphics-dialog select[aria-label="Список"]', 'bullet');
  const pv = await p.$eval('.graphics-dialog .gfx-preview', (n) => {
    const t = n.querySelector('text');
    return { lines: n.querySelectorAll('tspan').length, fill: t?.getAttribute('fill'), size: t?.getAttribute('font-size'), weight: t?.getAttribute('font-weight'), style: t?.getAttribute('font-style'), deco: t?.getAttribute('text-decoration'), anchor: t?.getAttribute('text-anchor'), first: n.querySelector('tspan')?.textContent };
  });
  ok(pv.lines >= 4, `длинный текст перенесён на несколько строк: ${pv.lines}`);
  eq([pv.fill, pv.size, pv.weight, pv.style, pv.deco, pv.anchor], ['#ff0000', '12', 'bold', 'italic', 'underline', 'start'], 'оформление текста в предпросмотре');
  ok(pv.first.startsWith('•'), `маркер списка: ${pv.first}`);
  await p.click('.graphics-dialog button.primary');
  await p.waitForTimeout(300);
  const spec = await p.evaluate(() => { let s = null; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'image') s = n.attrs.shape; }); return s; });
  eq([spec.textColor, spec.fontSize, spec.bold, spec.italic, spec.underline, spec.align, spec.valign, spec.list], ['#ff0000', 12, true, true, true, 'left', 'top', 'bullet'], 'свойства текста сохранены в фигуре');
  const back = await p.evaluate(() => { const E = window.ens; const b = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'f')); let s = null; b.doc.descendants((n) => { if (n.type.name === 'image') s = n.attrs.shape; }); return s; });
  eq([back.textColor, back.fontSize, back.bold, back.list, back.text.includes('Второй абзац')], ['#ff0000', 12, true, 'bullet', true], 'после круга docx');
});
// «Сохранить как рисунок»: выбор вида (текущий или исходный) и формата; PNG с прозрачностью, JPEG с белым фоном.
await test('рисунок: «Сохранить как рисунок» — вид и формат: поворот даёт прозрачные углы в PNG и белые в JPEG, есть исходный вид', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    const c = document.createElement('canvas'); c.width = 60; c.height = 60; const x = c.getContext('2d'); x.fillStyle = '#2060c0'; x.fillRect(0, 0, 60, 60);
    const png = c.toDataURL('image/png');
    const img = s.nodes.image.create({ src: png, width: 100, height: 100, alt: 'Кадр', rot: 45, orig: png, fx: { clip: '', bright: 10, contrast: 0, border: false, borderColor: '#000', borderW: 1, shadow: false, glow: false, soft: false, reflection: false } });
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, [s.text('Текст '), img])]), E.getMeta(), 'sv2');
  });
  await p.waitForFunction(() => [...document.querySelectorAll('.ProseMirror img')].every((i) => i.complete));
  await p.waitForTimeout(500);
  const b = await (await p.$('.ProseMirror img[src^="data:"]')).boundingBox();
  await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await p.waitForSelector('.img-ov:not([hidden])');
  const grab = async (view, fmt) => {
    await p.evaluate(() => {
      window.__dl = null;
      HTMLAnchorElement.prototype.click = function () { const a = this; fetch(a.href).then((r) => r.arrayBuffer()).then((buf) => { window.__dl = { name: a.download, type: '', bytes: [...new Uint8Array(buf)] }; }); };
    });
    await p.evaluate(() => window.ens.run('image.saveAs'));
    await p.waitForSelector('select[aria-label="Вид рисунка"]');
    await p.selectOption('select[aria-label="Вид рисунка"]', view);
    await p.selectOption('select[aria-label="Формат файла"]', fmt);
    await p.click('button.primary:has-text("Сохранить")');
    await p.waitForFunction(() => window.__dl, null, { timeout: 5000 });
    return p.evaluate(() => window.__dl);
  };
  const corner = (bytes, mime) => p.evaluate(async ({ bytes, mime }) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mime }));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
    return [...x.getImageData(0, 0, 1, 1).data];
  }, { bytes, mime });
  const png = await grab('current', 'auto');
  eq([...png.bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'изменённый рисунок сохраняется как PNG');
  eq((await corner(png.bytes, 'image/png'))[3], 0, 'угол PNG прозрачный');
  const jpg = await grab('current', 'jpeg');
  eq([...jpg.bytes.slice(0, 2)], [0xff, 0xd8], 'по выбору JPEG');
  ok(jpg.name.endsWith('.jpg'), `имя .jpg: ${jpg.name}`);
  const c = await corner(jpg.bytes, 'image/jpeg');
  ok(c[0] > 240 && c[1] > 240 && c[2] > 240, `угол JPEG белый: ${c}`);
  const orig = await grab('orig', 'auto');
  eq([...orig.bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'исходный вид: файл без поворота');
});
// Галерея стилей: образцы, применение, свой стиль из выделенного, правка и сброс встроенного.
await test('стили: галерея с образцами, применение, свой стиль, правка и сброс', async () => {
  const p = await page();
  await p.evaluate(() => {
    const E = window.ens, s = E.schema;
    E.loadDoc(s.nodes.doc.create(null, [s.nodes.paragraph.create(null, s.text('Первый абзац')), s.nodes.paragraph.create(null, s.text('Второй абзац'))]), E.getMeta(), 'st');
    localStorage.removeItem('ens-text.styles');
  });
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, 3))); E.view.focus(); });
  await p.evaluate(() => window.ens.run('styles.gallery'));
  await p.waitForSelector('.styles-gallery .style-card');
  const labels = await p.$$eval('.styles-gallery .style-card', (c) => c.map((x) => x.title));
  for (const need of ['Обычный', 'Заголовок 1', 'Название', 'Подзаголовок', 'Цитата', 'Без интервала']) ok(labels.includes(need), `в галерее есть «${need}»: ${labels}`);
  const sz = await p.$eval('.style-card[data-style="title"] div', (d) => getComputedStyle(d).fontSize);
  ok(parseFloat(sz) > 18, `образец «Название» крупный: ${sz}`);
  // Применяем «Название».
  await p.click('.style-card[data-style="title"]');
  const info = () => p.evaluate(() => { const E = window.ens; const n = E.view.state.doc.child(0); const m = n.firstChild.marks.map((x) => x.type.name + (x.attrs.size ? ':' + x.attrs.size : '') + (x.attrs.color ? ':' + x.attrs.color : '')); return { type: n.type.name, align: n.attrs.align, after: n.attrs.after, marks: m, second: E.view.state.doc.child(1).type.name }; });
  let a = await info();
  eq([a.type, a.align, a.after, a.second], ['paragraph', 'center', 12, 'paragraph'], 'Название: по центру, интервал после 12, второй абзац не тронут');
  ok(a.marks.some((m) => m.startsWith('textStyle:26')) && a.marks.includes('strong'), `размер 26 и жирный: ${a.marks}`);
  // Заголовок 1 снимает оформление «Названия».
  await p.evaluate(() => window.ens.run('styles.gallery'));
  await p.click('.style-card[data-style="h1"]');
  a = await info();
  eq([a.type, a.align, a.marks], ['heading', null, []], 'Заголовок 1: заголовок без прежнего оформления');
  // Свой стиль из выделенного: оформляем второй абзац и создаём стиль.
  await p.evaluate(() => { const E = window.ens; E.view.dispatch(E.view.state.tr.setSelection(E.pm.TextSelection.create(E.view.state.doc, E.view.state.doc.child(0).nodeSize + 2))); E.view.focus(); });
  await p.evaluate(() => window.ens.run('styles.gallery'));
  await p.click('.style-card[data-style="quote"]');
  await p.evaluate(() => window.ens.run('styles.gallery'));
  await p.click('button:has-text("Создать стиль из выделенного")');
  await p.fill('input[aria-label="Название стиля"]', 'Моя цитата');
  await p.click('button.primary:has-text("Создать")');
  await p.evaluate(() => window.ens.run('styles.gallery'));
  ok((await p.$$eval('.styles-gallery .style-card', (c) => c.map((x) => x.title))).includes('Моя цитата'), 'свой стиль появился в галерее');
  // Правка встроенного: «Цитата» без курсива.
  await p.click('.style-card[data-style="quote"] button:has-text("Изменить")');
  await p.waitForSelector('input[aria-label="Курсив"]');
  await p.uncheck('input[aria-label="Курсив"]');
  await p.click('button.primary:has-text("Сохранить")');
  await p.evaluate(() => window.ens.run('styles.gallery'));
  ok(await p.$('.style-card[data-style="quote"] button:has-text("Сбросить")'), 'у изменённого стиля есть «Сбросить»');
  await p.click('.style-card[data-style="quote"] button:has-text("Сбросить")');
  ok(!(await p.$('.style-card[data-style="quote"] button:has-text("Сбросить")')), 'после сброса кнопки нет');
  await p.evaluate(() => localStorage.removeItem('ens-text.styles'));
});
// Схемы: новые виды (цикл, пирамида, матрица, связи) и кнопки правки блоков (уровень, порядок, добавить, удалить).
await test('схема: новые виды и кнопки правки блоков', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.evaluate(() => window.ens.run('insert.scheme'));
  await p.waitForSelector('select[aria-label="Вид схемы"]');
  const kinds = await p.$$eval('select[aria-label="Вид схемы"] option', (o) => o.map((x) => x.value));
  for (const k of ['process', 'hierarchy', 'list', 'cycle', 'pyramid', 'matrix', 'relation']) ok(kinds.includes(k), `вид «${k}»: ${kinds}`);
  const ta = 'textarea[aria-label="Пункты схемы"]';
  await p.fill(ta, 'Центр\nА\nБ\nВ\nГ');
  const counts = {};
  for (const k of ['cycle', 'pyramid', 'matrix', 'relation', 'process']) {
    await p.selectOption('select[aria-label="Вид схемы"]', k);
    counts[k] = await p.$eval('.gfx-preview', (n) => ({ text: n.querySelectorAll('text').length, svg: !!n.querySelector('svg') }));
  }
  eq(Object.values(counts).every((c) => c.svg && c.text >= 5), true, `во всех видах 5 подписей: ${JSON.stringify(counts)}`);
  // Кнопки: понизить уровень второй строки, поднять и добавить.
  await p.selectOption('select[aria-label="Вид схемы"]', 'hierarchy');
  await p.fill(ta, 'Директор\nОтдел\nСектор');
  const sel = (i, j) => p.$eval(ta, (t, [a, b]) => { t.focus(); t.setSelectionRange(a, b); }, [i, j]);
  await sel(9, 9);
  await p.click('button:has-text("Понизить уровень")');
  eq(await p.inputValue(ta), 'Директор\n  Отдел\nСектор', 'понизить уровень');
  await p.click('button:has-text("Повысить уровень")');
  eq(await p.inputValue(ta), 'Директор\nОтдел\nСектор', 'повысить уровень');
  await p.click('button:has-text("Вниз")');
  eq(await p.inputValue(ta), 'Директор\nСектор\nОтдел', 'вниз');
  await p.click('button:has-text("Вверх")');
  eq(await p.inputValue(ta), 'Директор\nОтдел\nСектор', 'вверх');
  await p.click('button:has-text("Добавить блок")');
  eq(await p.inputValue(ta), 'Директор\nОтдел\nНовый блок\nСектор', 'добавить блок после выделенного');
  await p.click('button:has-text("Удалить блок")');
  eq(await p.inputValue(ta), 'Директор\nОтдел\nСектор', 'удалить блок');
  await p.click('.graphics-dialog button.primary');
  await p.waitForFunction(() => { let n = 0; window.ens.view.state.doc.descendants((x) => { if (x.type.name === 'image') n++; }); return n === 1; });
});
// Вкладка «Вставка»: однотипные кнопки собраны в выпадающие меню (Таблица, Фигуры, Ещё, Ссылки, Сноски, Символы, Литература, По-русски).
await test('лента «Вставка»: кнопки собраны в меню; пункт выполняет команду, Esc и щелчок мимо закрывают меню', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.click('#tabs .tab:has-text("Вставка")');
  const menus = await p.$$eval('#ribbon .ribbon-menu-btn', (b) => b.map((x) => x.title));
  eq(menus, ['Таблица', 'Фигуры', 'Ещё', 'Ссылки', 'Сноски', 'Символы', 'Литература', 'По-русски'], 'меню на ленте «Вставка»');
  ok((await p.$$('#ribbon .btn')).length <= 24, 'кнопок на ленте «Вставка» стало заметно меньше');
  await p.click('.ribbon-menu-btn[title="Ссылки"]');
  eq(await p.$$eval('.ribbon-menu-item', (x) => x.map((e) => e.dataset.command)), ['insert.link', 'insert.bookmark', 'insert.xref', 'insert.caption'], 'в меню «Ссылки» четыре команды');
  eq(await p.getAttribute('.ribbon-menu-btn[title="Ссылки"]', 'aria-expanded'), 'true', 'меню открыто');
  await p.keyboard.press('Escape');
  eq(await p.$$eval('.ribbon-menu', (x) => x.length), 0, 'Esc закрывает меню');
  await p.click('.ribbon-menu-btn[title="Символы"]');
  await p.mouse.click(600, 500);
  eq(await p.$$eval('.ribbon-menu', (x) => x.length), 0, 'щелчок мимо закрывает меню');
  // Пункт выполняет команду: «Символ…» открывает окно символов.
  await p.click('.ribbon-menu-btn[title="Символы"]');
  await p.click('.ribbon-menu-item[data-command="insert.symbol"]');
  await p.waitForSelector('.modal');
  eq(await p.$$eval('.ribbon-menu', (x) => x.length), 0, 'меню закрылось после выбора');
  await p.context().close();
});
// Лента в узком окне: группы не сжимаются (раньше «Абзац» в 900 px сжималась до 50 px, значки обрезались, подпись налезала на кнопки); лента прокручивается.
await test('лента: в узком окне группы не сжимаются, лента прокручивается по горизонтали', async () => {
  const p = await page();
  await p.setViewportSize({ width: 1400, height: 700 });
  // От 1500 px «Шрифт» шире (ADR-040), поэтому «широкое» окно здесь 1400.
  const wide = await p.$$eval('#ribbon .group', (g) => g.map((x) => Math.round(x.getBoundingClientRect().width)));
  await p.setViewportSize({ width: 700, height: 700 });
  await p.waitForTimeout(300);
  const r = await p.evaluate(() => { const rb = document.getElementById('ribbon'); return { groups: [...rb.querySelectorAll('.group')].map((x) => Math.round(x.getBoundingClientRect().width)), scroll: rb.scrollWidth > rb.clientWidth, over: getComputedStyle(rb).overflowX }; });
  eq(r.groups, wide, 'ширина групп в узком окне та же, что в широком');
  ok(r.scroll && r.over === 'auto', `лента прокручивается: ${JSON.stringify([r.scroll, r.over])}`);
  await p.context().close();
});
// Правый щелчок по таблице в плавающей рамке (так лежит адресат в письмах Р7): курсор встаёт в ячейку и открывается меню таблицы
// (раньше выделялась вся рамка как объект с ручками, и работать с ячейкой, строкой и столбцом было нельзя). Рамка по-прежнему выделяется как объект по своей кнопке.
await test('правый щелчок в таблице внутри плавающей рамки: курсор в ячейке и меню таблицы (строки, столбцы, объединение)', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', { name: 'src.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(fixture('r-7/!Выделение ГСМ Исходник.docx')) });
  await p.waitForFunction(() => document.querySelector('.frame-box td'));
  await p.waitForTimeout(800);
  const td = await (await p.$('.frame-box td')).boundingBox();
  await p.mouse.click(td.x + 8, td.y + td.height / 2, { button: 'right' });
  await p.waitForSelector('.context-menu:not([hidden])');
  const r = await p.evaluate(() => { const s = window.ens.view.state.selection; let rows = 0; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'frame') n.descendants((m) => { if (m.type.name === 'table_row') rows++; }); }); return { node: s.node?.type.name ?? null, empty: s.empty, rows, menu: [...document.querySelectorAll('.context-menu:not([hidden]) button')].map((x) => x.textContent) }; });
  eq([r.node, r.empty], [null, true], 'выделен курсор в ячейке, а не рамка как объект');
  for (const need of ['Вставить строку ниже', 'Вставить столбец справа', 'Удалить строку', 'Удалить столбец', 'Объединить ячейки', 'Свойства таблицы…']) ok(r.menu.some((m) => m.startsWith(need)), `в меню есть «${need}»: ${r.menu}`);
  await p.click('.context-menu button:has-text("Вставить строку ниже")');
  eq(await p.evaluate(() => { let rows = 0; window.ens.view.state.doc.descendants((n) => { if (n.type.name === 'frame') n.descendants((m) => { if (m.type.name === 'table_row') rows++; }); }); return rows; }), r.rows + 1, 'строка добавлена в таблицу рамки из меню');
  await p.context().close();
});
// «Всеядность» (ADR-036, шаг 1): формат по содержимому, txt/md/html, спасение повреждённых файлов, ошибки только когда читать нечего.
await test('открытие: формат по содержимому, txt (кодировки), Markdown, HTML', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens, enc = new TextEncoder();
    const kinds = (doc) => { const k = []; doc.forEach((n) => k.push(n.type.name + (n.attrs.level ? n.attrs.level : ''))); return k; };
    const text = (doc) => doc.textContent;
    const out = {};
    // txt: UTF-8, windows-1251, cp866
    const cp1251 = (s) => Uint8Array.from([...s].map((c) => { const n = c.charCodeAt(0); return n >= 0x410 && n <= 0x44f ? n - 0x350 : n === 0x401 ? 0xa8 : n === 0x451 ? 0xb8 : n; }));
    const cp866 = (s) => Uint8Array.from([...s].map((c) => { const n = c.charCodeAt(0); return n >= 0x410 && n <= 0x43f ? n - 0x410 + 0x80 : n >= 0x440 && n <= 0x44f ? n - 0x440 + 0xe0 : n; }));
    const sample = 'Привет, мир!\nВторая строка документа\n\nПосле пустой';
    const a = E.openAny(enc.encode(sample), 'a.txt');
    out.utf8 = [a.format, a.converted, kinds(a.doc).length, text(a.doc).includes('Привет, мир!')];
    const b = E.openAny(cp1251(sample), 'b.txt');
    out.cp1251 = [text(b.doc).includes('Вторая строка документа'), b.notes[0].includes('windows-1251')];
    const c = E.openAny(cp866(sample), 'c.txt');
    out.cp866 = [text(c.doc).includes('Вторая строка документа'), c.notes[0].includes('ibm866')];
    const bom = E.openAny(Uint8Array.from([0xff, 0xfe, ...[...'Текст'].flatMap((ch) => [ch.charCodeAt(0) & 255, ch.charCodeAt(0) >> 8])]), 'd.txt');
    out.utf16 = text(bom.doc);
    // Markdown
    const md = '# Заголовок\n\nАбзац с **жирным**, *курсивом* и [ссылкой](https://example.org).\n\n- пункт один\n- пункт два\n  - вложенный\n\n1. раз\n2. два\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n> цитата\n\n```\nкод\n```';
    const m = E.openAny(enc.encode(md), 'x.md');
    let strong = false, em = false, link = false;
    m.doc.descendants((n) => { for (const k of n.marks) { if (k.type.name === 'strong') strong = true; if (k.type.name === 'em') em = true; if (k.type.name === 'link') link = k.attrs.href; } });
    out.md = { format: m.format, first: kinds(m.doc)[0], strong, em, link, lists: kinds(m.doc).filter((k) => k.includes('list')).length, table: kinds(m.doc).includes('table'), nested: JSON.stringify(m.doc.toJSON()).split('bullet_list').length > 2, code: text(m.doc).includes('код') };
    // HTML
    const html = '<!doctype html><html><head><title>T</title><style>p{color:red}</style><script>alert(1)</script></head><body><h2>Раздел</h2><p>Текст <b>жирный</b> <a href="https://e.org">ссылка</a></p><ul><li>один</li><li>два</li></ul><table><tr><td>1</td><td>2</td></tr></table><img src="http://e.org/a.png" alt="лого"><script>x()</script></body></html>';
    const h = E.openAny(enc.encode(html), 'p.html');
    out.html = { format: h.format, kinds: kinds(h.doc), noScript: !text(h.doc).includes('alert') && !text(h.doc).includes('color'), note: h.notes[0], remote: text(h.doc).includes('[картинка: лого]') };
    // формат по содержимому, а не по расширению
    out.sniff = [E.openAny(enc.encode('{\\rtf1\\ansi Привет\\par}'), 'письмо.txt').format, E.openAny(enc.encode('<html><body><p>x</p></body></html>'), 'noext').format];
    return out;
  });
  eq(r.utf8, ['txt', true, 4, true], 'txt UTF-8: четыре строки, абзацы');
  eq(r.cp1251, [true, true], 'txt windows-1251 распознан');
  eq(r.cp866, [true, true], 'txt cp866 распознан');
  eq(r.utf16, 'Текст', 'txt UTF-16 с меткой');
  eq([r.md.format, r.md.first, r.md.strong, r.md.em, r.md.link, r.md.table, r.md.nested, r.md.code], ['md', 'heading1', true, true, 'https://example.org', true, true, true], 'Markdown: заголовок, жирный, курсив, ссылка, таблица, вложенный список, код');
  ok(r.md.lists >= 2, `Markdown: списки: ${r.md.lists}`);
  eq([r.html.format, r.html.noScript, r.html.remote], ['html', true, true], 'HTML: скрипты и стили не попали, удалённая картинка заменена подписью');
  ok(r.html.kinds.includes('heading2') && r.html.kinds.some((k) => k.includes('list')) && r.html.kinds.includes('table'), `HTML: заголовок, список, таблица: ${r.html.kinds}`);
  ok(r.html.note.includes('Не перенесено'), `HTML: в сообщении что не перенесено: ${r.html.note}`);
  eq(r.sniff, ['rtf', 'html'], 'формат определяется по содержимому, не по расширению');
  await p.context().close();
});

await test('открытие: повреждённые и нестандартные файлы открываются хотя бы частично, ошибка только когда читать нечего', async () => {
  const p = await page();
  const r = await p.evaluate((sampleArr) => {
    const E = window.ens, enc = new TextEncoder();
    const sample = new Uint8Array(sampleArr);
    const text = (o) => o.doc.textContent;
    const out = {};
    const whole = E.openAny(sample, 'sample.docx');
    out.whole = [whole.converted, text(whole).length > 50];
    const sampleText = text(whole);
    const head = sampleText.slice(0, 20);
    // обрезанный docx (центрального каталога нет)
    const cut = E.openAny(sample.subarray(0, Math.floor(sample.length * 0.7)), 'sample.docx');
    out.cut = [cut.converted, text(cut).length > 0, cut.notes[0].includes('Открыт только текст') || !cut.converted];
    // docx без styles.xml и numbering.xml, лишние части
    const z = E.unzip(sample);
    delete z['word/styles.xml']; delete z['word/numbering.xml']; z['junk.bin'] = enc.encode('мусор');
    const lean = E.openAny(E.zip(z), 'lean.docx');
    out.lean = [text(lean).includes(head)];
    // document.xml с мусором в конце
    const z2 = E.unzip(sample);
    const xml = new TextDecoder().decode(z2['word/document.xml']);
    z2['word/document.xml'] = enc.encode(xml.slice(0, Math.floor(xml.length * 0.6)));
    const broken = E.openAny(E.zip(z2), 'broken.docx');
    out.broken = [broken.converted, text(broken).length > 0];
    // чужое расширение, пустой, книга, мусор
    const attempts = {};
    const tryOpen = (k, bytes, name) => { try { const o = E.openAny(bytes, name); attempts[k] = 'открыт:' + o.format; } catch (e) { attempts[k] = String(e.message); } };
    tryOpen('empty', new Uint8Array(0), 'a.docx');
    tryOpen('xlsx', E.zip({ 'xl/workbook.xml': enc.encode('<x/>'), '[Content_Types].xml': enc.encode('<x/>') }), 'a.docx');
    tryOpen('noise', Uint8Array.from({ length: 400 }, (_, i) => (i * 7919) % 251), 'a.docx');
    tryOpen('zipjunk', E.zip({ 'a.txt': enc.encode('просто файл внутри архива') }), 'a.docx');
    out.attempts = attempts;
    // odt (упрощённо), rtf, doc
    const odt = E.zip({ mimetype: enc.encode('application/vnd.oasis.opendocument.text'), 'content.xml': enc.encode('<office:document-content><office:body><office:text><text:h text:outline-level="1">Заголовок ОДТ</text:h><text:p>Первый <text:span>абзац</text:span> документа</text:p><text:p/></office:text></office:body></office:document-content>') });
    const o = E.openAny(odt, 'x.odt');
    out.odt = [o.format, o.converted, text(o).includes('Заголовок ОДТ'), text(o).includes('Первый абзац документа'), o.doc.firstChild.type.name];
    const rtf = E.openAny(enc.encode("{\\rtf1\\ansi\\ansicpg1251{\\fonttbl{\\f0 Arial;}}\\pard Привет \\b мир\\b0\\par Вторая \\'e1\\'f3\\'ea\\'e2\\'e0 \\u1099?\\par}"), 'x.rtf');
    out.rtf = [rtf.format, text(rtf).includes('Вторая'), text(rtf).includes('бук'), text(rtf).includes('ы'), !text(rtf).includes('fonttbl')];
    // doc: сигнатура CFB + имя потока + текст UTF-16
    const wide = (s) => { const a = []; for (const ch of s) a.push(ch.charCodeAt(0) & 255, ch.charCodeAt(0) >> 8); return a; };
    const docBytes = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(600).fill(0), ...wide('WordDocument'), ...new Array(40).fill(0), ...wide('Текст старого документа Word 97\r\rВторой абзац после пустого'), 0, 0, 0, 0]);
    const dd = E.openAny(docBytes, 'x.doc');
    out.doc = [dd.format, dd.converted, text(dd).includes('Текст старого документа')];
    return out;
  }, fixture('sample.docx'));
  eq(r.whole, [false, true], 'целый docx открывается как раньше (не converted)');
  eq(r.cut[0], true, 'обрезанный docx: помечен как восстановленный');
  ok(r.cut[1], 'обрезанный docx: текст получен');
  ok(r.lean[0], 'docx без styles.xml и numbering.xml открылся с текстом');
  eq(r.broken, [true, true], 'document.xml с обрывом: текст восстановлен');
  ok(r.attempts.empty.includes('пустой'), `пустой файл: ${r.attempts.empty}`);
  ok(r.attempts.xlsx.includes('ENS-Table'), `книга Excel: подсказка про ENS-Table: ${r.attempts.xlsx}`);
  ok(r.attempts.noise.includes('текста') || r.attempts.noise.includes('не найдено'), `мусор: ошибка: ${r.attempts.noise}`);
  ok(r.attempts.zipjunk.startsWith('открыт') || r.attempts.zipjunk.includes('текст'), `архив с текстом: ${r.attempts.zipjunk}`);
  eq([r.odt[0], r.odt[1], r.odt[2], r.odt[3], r.odt[4]], ['odt', true, true, true, 'heading'], 'odt: заголовок и абзац (упрощённо)');
  eq(r.rtf, ['rtf', true, true, true, true], 'rtf: текст, кодовая страница, \\u, служебные группы отброшены');
  eq(r.doc, ['doc', true, true], 'doc: текст из UTF-16 по сигнатуре CFB');
  await p.context().close();
});

await test('открытие: файл .txt и .md через кнопку «Открыть» — новый несохранённый документ, сообщение о преобразовании', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', { name: 'заметка.txt', mimeType: 'text/plain', buffer: Buffer.from('Первая строка\nВторая строка', 'utf8') });
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('Вторая строка'));
  const st = await p.evaluate(() => ({ dirty: window.ens.isDirty(), notice: document.getElementById('notice')?.textContent ?? '', hidden: document.getElementById('notice')?.hidden }));
  eq(st.dirty, true, 'преобразованный документ считается несохранённым (сохранить можно как .docx)');
  ok(!st.hidden && st.notice.includes('Простой текст открыт как документ'), `плашка: ${st.notice}`);
  await p.setInputFiles('#file-input', { name: 'мусор.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('это не zip, а просто длинная строка текста о том что файл испорчен') });
  await p.waitForFunction(() => window.ens.view.state.doc.textContent.includes('файл испорчен'));
  await p.context().close();
});
// Все настоящие docx из tests/fixtures (Word, Р7-Офис, python-docx, комментарии): целиком открываются как есть, обрезанные на 50 % и 90 % открываются с текстом.
await test('открытие: все docx из образцов целиком и обрезанные не падают', async () => {
  const p = await page();
  const names = ['sample.docx', 'frames.docx', 'floats.docx', 'sections.docx', 'lossy.docx', 'header.docx', 'r-7/0. Бланк_письма_пример.docx', 'windows/commens-docs.docx'];
  const res = await p.evaluate((files) => {
    const E = window.ens;
    return files.map(({ name, bytes }) => {
      const b = new Uint8Array(bytes);
      const one = (data) => { try { const o = E.openAny(data, name); return { ok: true, converted: o.converted, len: o.doc.textContent.length, note: o.notes[0] ?? '' }; } catch (e) { return { ok: false, err: String(e.message) }; } };
      return { name, whole: one(b), half: one(b.subarray(0, Math.floor(b.length * 0.5))), most: one(b.subarray(0, Math.floor(b.length * 0.9))) };
    });
  }, names.map((n) => ({ name: n, bytes: fixture(n) })));
  for (const r of res) {
    ok(r.whole.ok && !r.whole.converted, `${r.name}: целиком как docx: ${JSON.stringify(r.whole)}`);
    ok(r.most.ok, `${r.name}: обрезан на 90 %: ${JSON.stringify(r.most)}`);
    ok(r.half.ok || /текста/.test(r.half.err), `${r.name}: обрезан на 50 %: открыт или честно «текста нет»: ${JSON.stringify(r.half)}`);
  }
  ok(res.filter((r) => r.half.ok && r.half.len > 0).length >= 5, `обрезанные на половину в большинстве дают текст: ${res.map((r) => r.half.len)}`);
  await p.context().close();
});
// ODT (ADR-036, шаг 2): файлы, сохранённые LibreOffice из docx (tests/fixtures/odt): оформление, списки, таблицы, колонтитулы, круг через docx.
await test('odt: оформление, списки, таблица с объединением, колонтитулы и поля страницы из файла LibreOffice, круг через docx', async () => {
  const p = await page();
  const r = await p.evaluate((rich) => {
    const E = window.ens;
    const o = E.openAny(new Uint8Array(rich), 'rich.odt');
    const out = { format: o.format, converted: o.converted, notes: o.notes, page: o.meta.page, defaults: o.meta.defaults };
    const marks = new Map(); const blocks = [];
    o.doc.forEach((n) => { blocks.push([n.type.name, n.attrs.level ?? '', n.attrs.align ?? '', n.attrs.after ?? '', n.attrs.indent ?? '', n.attrs.first ?? '', n.attrs.pageBreakBefore ? 'pb' : '', n.textContent.slice(0, 30)]); });
    o.doc.descendants((n) => { if (n.isText) for (const m of n.marks) marks.set(m.type.name + (m.type.name === 'textStyle' ? JSON.stringify(m.attrs) : ''), n.text); });
    out.blocks = blocks; out.marks = [...marks.keys()];
    let table = null; o.doc.forEach((n) => { if (n.type.name === 'table') { const rows = []; n.forEach((r2) => { const cells = []; r2.forEach((c) => cells.push([c.attrs.colspan, c.attrs.rowspan, c.textContent])); rows.push(cells); }); table = { borders: n.attrs.borders, rows }; } });
    out.table = table;
    const lists = []; o.doc.forEach((n) => { if (n.type.name.endsWith('_list')) lists.push([n.type.name, n.childCount, n.attrs.fmt ?? '']); });
    out.lists = lists;
    out.header = JSON.stringify(o.meta.hf.header ?? null).includes('Колонтитул вверху');
    out.footer = JSON.stringify(o.meta.hf.footer ?? null).includes('Колонтитул внизу');
    // круг: odt → docx → docx
    const bytes = E.exportDocx(o.doc, o.meta, 'rich');
    const back = E.importDocx(bytes);
    out.round = [back.doc.textContent === o.doc.textContent, back.doc.childCount === o.doc.childCount];
    return out;
  }, fixture('odt/rich.odt'));
  eq([r.format, r.converted], ['odt', true], 'формат odt распознан, документ новый (converted)');
  ok(r.blocks[0][0] === 'heading' && r.blocks[0][1] === 1 && r.blocks[0][7].startsWith('Заголовок первого'), `заголовок 1: ${JSON.stringify(r.blocks[0])}`);
  ok(r.blocks.some((b) => b[0] === 'heading' && b[1] === 2), 'заголовок 2');
  for (const m of ['strong', 'em', 'underline']) ok(r.marks.includes(m), `метка ${m}: ${r.marks}`);
  ok(r.marks.some((m) => m.startsWith('textStyle') && m.includes('#c00000') && m.includes('"size":16') && m.includes('Arial')), `цвет, размер, шрифт: ${r.marks}`);
  const center = r.blocks.find((b) => b[7].startsWith('Выровнено'));
  eq([center[2], Math.round(center[3])], ['center', 12], 'выравнивание по центру и интервал после 12 pt');
  const ind = r.blocks.find((b) => b[7].startsWith('Отступ слева'));
  eq([Math.round(ind[4]), Math.round(ind[5])], [57, 28], 'отступ слева 2 см и красная строка 1 см');
  ok(r.blocks.some((b) => b[6] === 'pb' && b[7].startsWith('Текст на второй')), 'разрыв страницы перед абзацем');
  eq(r.lists, [['bullet_list', 3, ''], ['ordered_list', 3, 'decimal']], 'маркированный и нумерованный списки по три пункта');
  eq([r.table.rows.length, r.table.rows[0][0][0], r.table.rows[0].length, r.table.borders], [3, 2, 2, true], 'таблица 3 строки, первая ячейка на два столбца, границы');
  ok(r.table.rows[1][2][2] === 'Ячейка 2.3', 'ячейки читаются по строкам');
  ok(Math.abs(r.page.left - 85) < 1 && Math.abs(r.page.right - 42.5) < 1, `поля страницы 3 и 1,5 см: ${r.page.left}, ${r.page.right}`);
  ok(r.header && r.footer, 'верхний и нижний колонтитулы');
  eq(r.round, [true, true], 'круг odt → docx → открыть: текст и число блоков те же');
  await p.context().close();
});

await test('odt: все образцы из LibreOffice открываются целиком и обрезанные; картинки, надписи и потери перечисляются', async () => {
  const p = await page();
  const names = ['rich', 'sample', 'header', 'floats', 'frames', 'sections'];
  const res = await p.evaluate((files) => {
    const E = window.ens;
    return files.map(({ name, bytes }) => {
      const b = new Uint8Array(bytes);
      const one = (data) => { try { const o = E.openAny(data, name + '.odt'); let imgs = 0, tables = 0, frames = 0, floatImgs = 0; o.doc.descendants((n) => { if (n.type.name === 'image') { imgs++; if (n.attrs.float) floatImgs++; } if (n.type.name === 'table') tables++; if (n.type.name === 'frame') frames++; }); return { ok: true, len: o.doc.textContent.length, imgs, tables, frames, floatImgs, note: o.notes[0] }; } catch (e) { return { ok: false, err: String(e.message) }; } };
      return { name, whole: one(b), cut: one(b.subarray(0, Math.floor(b.length * 0.6))) };
    });
  }, names.map((n) => ({ name: n, bytes: fixture(`odt/${n}.odt`) })));
  for (const r of res) {
    ok(r.whole.ok && r.whole.len > 0, `${r.name}.odt целиком: ${JSON.stringify(r.whole)}`);
    ok(!r.whole.note.includes('повреждён'), `${r.name}.odt: не принят за повреждённый: ${r.whole.note}`);
    ok(r.cut.ok || /текста/.test(r.cut.err), `${r.name}.odt обрезан: открыт или честно «текста нет»: ${JSON.stringify(r.cut)}`);
  }
  const by = Object.fromEntries(res.map((r) => [r.name, r.whole]));
  ok(res.find((r) => r.name === 'frames').whole.frames > 0, 'frames.odt: надписи читаются как рамки');
  ok(res.find((r) => r.name === 'floats').whole.floatImgs > 0, 'floats.odt: положение картинок читается');
  ok(by.floats.imgs >= 1, `floats.odt: картинки встроены: ${by.floats.imgs}`);
  ok(by.sample.tables >= 1, `sample.odt: таблицы: ${by.sample.tables}`);
  await p.context().close();
});
// RTF (ADR-036, шаг 3): файлы, сохранённые LibreOffice из docx (tests/fixtures/rtf).
await test('rtf: оформление, списки, таблица с объединением, колонтитулы, поля страницы из файла LibreOffice, круг через docx', async () => {
  const p = await page();
  const r = await p.evaluate((rich) => {
    const E = window.ens;
    const o = E.openAny(new Uint8Array(rich), 'rich.rtf');
    const out = { format: o.format, converted: o.converted, notes: o.notes, page: o.meta.page };
    const marks = new Map(); const blocks = [];
    o.doc.forEach((n) => { blocks.push([n.type.name, n.attrs.level ?? '', n.attrs.align ?? '', n.attrs.after ?? '', n.attrs.indent ?? '', n.attrs.first ?? '', n.attrs.pageBreakBefore ? 'pb' : '', n.textContent.slice(0, 30)]); });
    o.doc.descendants((n) => { if (n.isText) for (const m of n.marks) marks.set(m.type.name + (m.type.name === 'textStyle' ? JSON.stringify(m.attrs) : ''), n.text); });
    out.blocks = blocks; out.marks = [...marks.keys()];
    let table = null; o.doc.forEach((n) => { if (n.type.name === 'table') { const rows = []; n.forEach((r2) => { const cells = []; r2.forEach((c) => cells.push([c.attrs.colspan, c.attrs.rowspan, c.textContent])); rows.push(cells); }); table = { rows }; } });
    out.table = table;
    const lists = []; o.doc.forEach((n) => { if (n.type.name.endsWith('_list')) lists.push([n.type.name, n.childCount, n.attrs.fmt ?? '']); });
    out.lists = lists;
    out.header = JSON.stringify(o.meta.hf.header ?? null).includes('Колонтитул вверху');
    out.footer = JSON.stringify(o.meta.hf.footer ?? null).includes('Колонтитул внизу');
    const bytes = E.exportDocx(o.doc, o.meta, 'rich');
    const back = E.importDocx(bytes);
    out.round = [back.doc.textContent === o.doc.textContent, back.doc.childCount === o.doc.childCount];
    return out;
  }, fixture('rtf/rich.rtf'));
  eq([r.format, r.converted], ['rtf', true], 'формат rtf распознан');
  ok(r.blocks[0][0] === 'heading' && r.blocks[0][1] === 1 && r.blocks[0][7].startsWith('Заголовок первого'), `заголовок 1: ${JSON.stringify(r.blocks[0])}`);
  ok(r.blocks.some((b) => b[0] === 'heading' && b[1] === 2), 'заголовок 2');
  for (const m of ['strong', 'em', 'underline']) ok(r.marks.includes(m), `метка ${m}: ${r.marks}`);
  ok(r.marks.some((m) => m.startsWith('textStyle') && m.includes('#c00000') && m.includes('"size":16') && m.includes('Arial')), `цвет, размер, шрифт: ${r.marks}`);
  const center = r.blocks.find((b) => b[7].startsWith('Выровнено'));
  eq([center[2], Math.round(center[3])], ['center', 12], 'выравнивание по центру и интервал после 12 pt');
  const ind = r.blocks.find((b) => b[7].startsWith('Отступ слева'));
  eq([Math.round(ind[4]), Math.round(ind[5])], [57, 28], 'отступ слева 2 см и красная строка 1 см');
  ok(r.blocks.some((b) => b[6] === 'pb' && b[7].startsWith('Текст на второй')), 'разрыв страницы перед абзацем');
  eq(r.lists, [['bullet_list', 3, ''], ['ordered_list', 3, 'decimal']], 'маркированный и нумерованный списки по три пункта');
  eq([r.table.rows.length, r.table.rows[0][0][0], r.table.rows[0].length], [3, 2, 2], 'таблица 3 строки, первая ячейка на два столбца');
  ok(r.table.rows[1][2][2] === 'Ячейка 2.3', 'ячейки читаются по строкам');
  ok(Math.abs(r.page.left - 85) < 1 && Math.abs(r.page.right - 42.5) < 1, `поля страницы 3 и 1,5 см: ${r.page.left}, ${r.page.right}`);
  ok(r.header && r.footer, 'верхний и нижний колонтитулы');
  eq(r.round, [true, true], 'круг rtf → docx → открыть: текст и число блоков те же');
  await p.context().close();
});

await test('rtf: все образцы из LibreOffice открываются целиком и обрезанные; картинки и потери', async () => {
  const p = await page();
  const names = ['rich', 'sample', 'header', 'floats', 'frames', 'sections'];
  const res = await p.evaluate((files) => {
    const E = window.ens;
    return files.map(({ name, bytes }) => {
      const b = new Uint8Array(bytes);
      const one = (data) => { try { const o = E.openAny(data, name + '.rtf'); let imgs = 0, tables = 0; o.doc.descendants((n) => { if (n.type.name === 'image') imgs++; if (n.type.name === 'table') tables++; }); return { ok: true, len: o.doc.textContent.length, imgs, tables, note: o.notes[0] }; } catch (e) { return { ok: false, err: String(e.message) }; } };
      return { name, whole: one(b), cut: one(b.subarray(0, Math.floor(b.length * 0.5))) };
    });
  }, names.map((n) => ({ name: n, bytes: fixture(`rtf/${n}.rtf`) })));
  for (const r of res) {
    ok(r.whole.ok && r.whole.len > 0, `${r.name}.rtf целиком: ${JSON.stringify(r.whole)}`);
    ok(!r.whole.note.includes('повреждён'), `${r.name}.rtf: не принят за повреждённый: ${r.whole.note}`);
    ok(r.cut.ok && r.cut.len > 0, `${r.name}.rtf обрезан: открыт с текстом: ${JSON.stringify(r.cut)}`);
  }
  const by = Object.fromEntries(res.map((r) => [r.name, r.whole]));
  ok(by.floats.imgs >= 1, `floats.rtf: картинки встроены: ${by.floats.imgs}`);
  ok(by.sample.tables >= 1, `sample.rtf: таблицы: ${by.sample.tables}`);
  await p.context().close();
});
// DOC (ADR-036, шаг 4): файлы Word 97, сохранённые LibreOffice из docx (tests/fixtures/doc).
await test('doc: оформление, списки, таблица с объединением, колонтитулы, поля страницы из файла LibreOffice, круг через docx', async () => {
  const p = await page();
  const r = await p.evaluate((rich) => {
    const E = window.ens;
    const o = E.openAny(new Uint8Array(rich), 'rich.doc');
    const out = { format: o.format, converted: o.converted, notes: o.notes, page: o.meta.page };
    const marks = new Map(); const blocks = [];
    o.doc.forEach((n) => { blocks.push([n.type.name, n.attrs.level ?? '', n.attrs.align ?? '', n.attrs.after ?? '', n.attrs.indent ?? '', n.attrs.first ?? '', n.attrs.pageBreakBefore ? 'pb' : '', n.textContent.slice(0, 30)]); });
    o.doc.descendants((n) => { if (n.isText) for (const m of n.marks) marks.set(m.type.name + (m.type.name === 'textStyle' ? JSON.stringify(m.attrs) : ''), n.text); });
    out.blocks = blocks; out.marks = [...marks.keys()];
    let table = null; o.doc.forEach((n) => { if (n.type.name === 'table') { const rows = []; n.forEach((r2) => { const cells = []; r2.forEach((c) => cells.push([c.attrs.colspan, c.attrs.rowspan, c.textContent])); rows.push(cells); }); table = { rows }; } });
    out.table = table;
    const lists = []; o.doc.forEach((n) => { if (n.type.name.endsWith('_list')) lists.push([n.type.name, n.childCount, n.attrs.fmt ?? '']); });
    out.lists = lists;
    out.header = JSON.stringify(o.meta.hf.header ?? null).includes('Колонтитул вверху');
    out.footer = JSON.stringify(o.meta.hf.footer ?? null).includes('Колонтитул внизу');
    const bytes = E.exportDocx(o.doc, o.meta, 'rich');
    const back = E.importDocx(bytes);
    out.round = [back.doc.textContent === o.doc.textContent, back.doc.childCount === o.doc.childCount];
    return out;
  }, fixture('doc/rich.doc'));
  eq([r.format, r.converted], ['doc', true], 'формат doc распознан');
  ok(r.blocks[0][0] === 'heading' && r.blocks[0][1] === 1 && r.blocks[0][7].startsWith('Заголовок первого'), `заголовок 1: ${JSON.stringify(r.blocks[0])}`);
  ok(r.blocks.some((b) => b[0] === 'heading' && b[1] === 2), 'заголовок 2');
  for (const m of ['strong', 'em', 'underline']) ok(r.marks.includes(m), `метка ${m}: ${r.marks}`);
  ok(r.marks.some((m) => m.startsWith('textStyle') && m.includes('#c00000') && m.includes('"size":16') && m.includes('Arial')), `цвет, размер, шрифт: ${r.marks}`);
  const center = r.blocks.find((b) => b[7].startsWith('Выровнено'));
  eq([center[2], Math.round(center[3])], ['center', 12], 'выравнивание по центру и интервал после 12 pt');
  const ind = r.blocks.find((b) => b[7].startsWith('Отступ слева'));
  eq([Math.round(ind[4]), Math.round(ind[5])], [57, 28], 'отступ слева 2 см и красная строка 1 см');
  ok(r.blocks.some((b) => b[6] === 'pb' && b[7].startsWith('Текст на второй')), 'разрыв страницы перед абзацем');
  eq(r.lists, [['bullet_list', 3, ''], ['ordered_list', 3, 'decimal']], 'маркированный и нумерованный списки по три пункта');
  eq([r.table.rows.length, r.table.rows[0][0][0], r.table.rows[0].length], [3, 2, 2], 'таблица 3 строки, первая ячейка на два столбца');
  ok(r.table.rows[1][2][2] === 'Ячейка 2.3', 'ячейки читаются по строкам');
  ok(Math.abs(r.page.left - 85) < 1 && Math.abs(r.page.right - 42.5) < 1, `поля страницы 3 и 1,5 см: ${r.page.left}, ${r.page.right}`);
  ok(r.header && r.footer, 'верхний и нижний колонтитулы');
  eq(r.round, [true, true], 'круг doc → docx → открыть: текст и число блоков те же');
  await p.context().close();
});

await test('doc: все образцы из LibreOffice открываются целиком и обрезанные; картинки и потери', async () => {
  const p = await page();
  const names = ['rich', 'sample', 'header', 'floats', 'frames', 'sections'];
  const res = await p.evaluate((files) => {
    const E = window.ens;
    return files.map(({ name, bytes }) => {
      const b = new Uint8Array(bytes);
      const one = (data) => { try { const o = E.openAny(data, name + '.doc'); let imgs = 0, tables = 0; o.doc.descendants((n) => { if (n.type.name === 'image') imgs++; if (n.type.name === 'table') tables++; }); return { ok: true, len: o.doc.textContent.length, imgs, tables, note: o.notes[0] }; } catch (e) { return { ok: false, err: String(e.message) }; } };
      return { name, whole: one(b), cut: one(b.subarray(0, Math.floor(b.length * 0.5))) };
    });
  }, names.map((n) => ({ name: n, bytes: fixture(`doc/${n}.doc`) })));
  for (const r of res) {
    ok(r.whole.ok && r.whole.len > 0, `${r.name}.doc целиком: ${JSON.stringify(r.whole)}`);
    ok(!r.whole.note.includes('повреждён'), `${r.name}.doc: не принят за повреждённый: ${r.whole.note}`);
    ok(r.cut.ok && r.cut.len > 0, `${r.name}.doc обрезан: открыт с текстом: ${JSON.stringify(r.cut)}`);
  }
  const by = Object.fromEntries(res.map((r) => [r.name, r.whole]));
  ok(by.sample.tables >= 1, `sample.doc: таблицы: ${by.sample.tables}`);
  await p.context().close();
});
// RTF в стиле Word: \'hh по кодовой странице шрифта (\fcharset204), поля-ссылки, таблица, сноска, повреждённая концовка.
await test('rtf: файл в стиле Word (кодовая страница, ссылка, таблица, сноска) и «грязные» варианты', async () => {
  const p = await page();
  const r = await p.evaluate(() => {
    const E = window.ens;
    const cp = (s) => [...s].map((c) => { const n = c.charCodeAt(0); return n >= 0x410 && n <= 0x44f ? `\\'${(n - 0x350).toString(16)}` : c; }).join('');
    const rtf = (body) => new TextEncoder().encode(body);
    const word = `{\\rtf1\\ansi\\ansicpg1251\\deff0{\\fonttbl{\\f0\\fnil\\fcharset204 Times New Roman;}}{\\colortbl;\\red255\\green0\\blue0;}{\\stylesheet{\\s0 Normal;}{\\s1\\sbasedon0 heading 1;}}\\paperw11906\\paperh16838\\margl1701\\margr850\\margt1134\\margb1134
\\pard\\plain \\s1\\qc \\b\\f0\\fs32 ${cp('Заголовок')}\\par
\\pard\\plain \\f0\\fs24 ${cp('Привет, ')}{\\field{\\*\\fldinst HYPERLINK "https://example.org"}{\\fldrslt {\\ul ${cp('ссылка')}}}}${cp(' и ')}{\\cf1 ${cp('красный')}}\\par
\\trowd\\trgaph108\\cellx3000\\cellx6000\\pard\\intbl ${cp('А')}\\cell ${cp('Б')}\\cell\\row
\\trowd\\trgaph108\\cellx3000\\cellx6000\\pard\\intbl ${cp('В')}\\cell ${cp('Г')}\\cell\\row
\\pard\\plain ${cp('Текст со сноской')}{\\super\\chftn}{\\footnote \\pard\\plain {\\super\\chftn} ${cp('примечание')}}\\par
}`;
    const o = E.openAny(rtf(word), 'w.rtf');
    const out = { fmt: o.format, notes: o.notes[0] };
    const kinds = []; o.doc.forEach((n) => kinds.push(n.type.name + (n.attrs.level ?? '')));
    out.kinds = kinds;
    out.text = o.doc.textContent;
    let link = null, red = false, fn = null;
    o.doc.descendants((n) => { if (n.isText) for (const m of n.marks) { if (m.type.name === 'link') link = m.attrs.href; if (m.type.name === 'textStyle' && m.attrs.color === '#ff0000') red = true; } if (n.type.name === 'footnote') fn = JSON.stringify(n.attrs.content); });
    out.link = link; out.red = red; out.fn = fn;
    out.page = [Math.round(o.meta.page.w), Math.round(o.meta.page.left)];
    out.align = o.doc.firstChild.attrs.align;
    // грязные варианты: обрыв на середине, лишние закрывающие скобки, неизвестные группы
    const cut = E.openAny(rtf(word.slice(0, Math.floor(word.length * 0.6))), 'c.rtf');
    out.cut = cut.doc.textContent.includes('Привет');
    const noisy = E.openAny(rtf('{\\rtf1\\ansi{\\*\\unknownthing {\\foo bar}} Просто текст }}} с лишними скобками \\par Второй абзац {\\*\\shapes}}'), 'n.rtf');
    out.noisy = noisy.doc.textContent;
    return out;
  });
  eq(r.fmt, 'rtf', 'формат rtf');
  eq(r.kinds.slice(0, 3), ['heading1', 'paragraph', 'table'], 'заголовок (по названию стиля), абзац, таблица');
  ok(r.text.includes('Заголовок') && r.text.includes('Привет, ссылка и красный'), `кириллица по кодовой странице шрифта: ${r.text}`);
  eq([r.link, r.red], ['https://example.org', true], 'ссылка из поля и красный цвет');
  ok(r.fn && r.fn.includes('примечание'), `сноска: ${r.fn}`);
  eq(r.page, [595, 85], 'размер страницы A4 и левое поле 3 см');
  eq(r.align, 'center', 'заголовок по центру');
  ok(r.cut, 'обрезанный rtf открывается с текстом');
  ok(r.noisy.includes('Просто текст') && r.noisy.includes('Второй абзац') && !r.noisy.includes('unknownthing') && !r.noisy.includes('bar'), `грязный rtf: ${r.noisy}`);
  await p.context().close();
});
// Картинки png и jpeg в строке текста: odt, rtf и doc, сохранённые LibreOffice из одного docx.
await test('картинки в строке: png и jpeg читаются из odt, rtf и doc, размер сохраняется', async () => {
  const p = await page();
  const res = await p.evaluate((files) => {
    const E = window.ens;
    return files.map(({ name, bytes }) => {
      const o = E.openAny(new Uint8Array(bytes), name);
      const imgs = [];
      o.doc.descendants((n) => { if (n.type.name === 'image') imgs.push([n.attrs.src.slice(0, 15), n.attrs.width, n.attrs.height]); });
      return { name, imgs, text: o.doc.textContent.includes('Между картинками') };
    });
  }, ['pics.odt', 'pics.rtf', 'pics.doc'].map((n) => ({ name: n, bytes: fixture(`${n.split('.')[1]}/${n}`) })));
  for (const r of res) {
    eq(r.imgs.length, 2, `${r.name}: две картинки`);
    ok(r.imgs[0][0].includes('png') && r.imgs[1][0].includes('jpeg'), `${r.name}: png и jpeg: ${JSON.stringify(r.imgs)}`);
    ok(r.imgs[0][1] > 100 && r.imgs[0][1] < 200 && r.imgs[1][1] > 150 && r.imgs[1][1] < 260, `${r.name}: ширина около 4 и 5 см: ${r.imgs[0][1]}, ${r.imgs[1][1]}`);
    ok(r.text, `${r.name}: текст между картинками`);
  }
  await p.context().close();
});
// DOC: повреждённые и необычные файлы не роняют программу: обрыв, мусор после сигнатуры CFB, пустой поток.
await test('doc: обрезанный и повреждённый файл открываются с текстом или честной ошибкой, пароль называется причиной', async () => {
  const p = await page();
  const r = await p.evaluate((rich) => {
    const E = window.ens;
    const b = new Uint8Array(rich);
    const out = {};
    const tryOpen = (k, data) => { try { const o = E.openAny(data, 'x.doc'); out[k] = { ok: true, len: o.doc.textContent.length, note: o.notes[0].slice(0, 60) }; } catch (e) { out[k] = { ok: false, err: e.message }; } };
    for (const f of [0.3, 0.5, 0.8, 0.95]) tryOpen('cut' + f, b.subarray(0, Math.floor(b.length * f)));
    // портим середину файла (таблица форматирования)
    const bad = b.slice(); for (let i = 3000; i < 6000 && i < bad.length; i += 7) bad[i] = 0xff;
    tryOpen('bad', bad);
    // только сигнатура CFB и мусор
    const junk = new Uint8Array(2048); junk.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); for (let i = 8; i < junk.length; i++) junk[i] = (i * 31) & 255;
    tryOpen('junk', junk);
    // флаг шифрования в FIB: ищем сигнатуру A5EC в потоке WordDocument и ставим бит
    const enc = b.slice();
    for (let i = 0; i + 12 < enc.length; i++) if (enc[i] === 0xec && enc[i + 1] === 0xa5 && [0xc1, 0x01, 0x0c, 0x12].includes(enc[i + 2]) && enc[i + 3] <= 1) { enc[i + 11] |= 0x01; break; }
    tryOpen('enc', enc);
    return out;
  }, fixture('doc/rich.doc'));
  for (const k of ['cut0.5', 'cut0.8', 'cut0.95']) ok(r[k].ok && r[k].len > 0, `${k}: открыт с текстом: ${JSON.stringify(r[k])}`);
  ok(r['cut0.3'].ok || /текст|найден|CFB|прочесть/i.test(r['cut0.3'].err), `cut0.3: открыт или честная ошибка: ${JSON.stringify(r['cut0.3'])}`);
  ok(r.bad.ok, `повреждённая середина: открыт: ${JSON.stringify(r.bad)}`);
  ok(r.junk.ok === false && !/undefined|TypeError|Cannot/.test(r.junk.err), `мусор после сигнатуры: понятная ошибка: ${JSON.stringify(r.junk)}`);
  ok(r.enc.ok === false && r.enc.err.includes('парол'), `пароль: ${JSON.stringify(r.enc)}`);
  await p.context().close();
});
// «Сохранить как»: окно выбора формата (docx, odt, rtf, PDF через печать) со списком того, что формат не сохраняет (ADR-036).
await test('сохранить как: окно с выбором формата; docx по умолчанию; PDF ведёт в печать с подсказкой; экспорт не меняет «несохранённость»', async () => {
  const p = await page();
  await p.click('.ProseMirror');
  await p.keyboard.type('Текст документа');
  await p.evaluate(() => window.ens.run('file.saveAs'));
  await p.waitForSelector('select[aria-label="Формат файла"]');
  const opts = await p.$$eval('select[aria-label="Формат файла"] option', (o) => o.map((x) => x.value));
  ok(opts[0] === 'docx' && opts.includes('pdf'), `форматы: ${opts}`);
  eq(await p.$eval('select[aria-label="Формат файла"]', (s) => s.value), 'docx', 'docx по умолчанию');
  eq(await p.$eval('#dialog .modal .dlg-row span', (s) => s.textContent), '.docx', 'расширение .docx рядом с именем');
  await p.selectOption('select[aria-label="Формат файла"]', 'pdf');
  const t = await p.textContent('#dialog');
  ok(t.includes('Сохранить как PDF') && t.includes('Открыть печать'), `подсказка про печать: ${t.slice(0, 160)}`);
  // Esc закрывает окно, документ не тронут.
  await p.keyboard.press('Escape');
  await p.waitForSelector('#dialog', { state: 'hidden' });
  eq(await p.evaluate(() => window.ens.isDirty()), true, 'после отмены документ по-прежнему несохранён');
  // docx: скачивание, как раньше.
  const dl = p.waitForEvent('download');
  await p.evaluate(() => window.ens.run('file.saveAs'));
  await p.waitForSelector('select[aria-label="Формат файла"]');
  await p.fill('input[aria-label="Имя файла"]', 'Letter');
  await p.click('#dialog button.primary');
  const d = await dl;
  eq(d.suggestedFilename(), 'Letter.docx', 'скачан Letter.docx');
  await p.context().close();
});
// Запись ODT (ADR-036): круг «открыть → ODT → открыть своим читателем» на образцах; mimetype первым и без сжатия.
await test('запись odt: круг на образцах (текст, блоки, таблицы, списки, картинки, колонтитулы), mimetype первым', async () => {
  const p = await page();
  const names = [['odt/rich.odt', 'rich.odt'], ['odt/pics.odt', 'pics.odt'], ['odt/header.odt', 'header.odt'], ['odt/sample.odt', 'sample.odt'], ['sample.docx', 'sample.docx']];
  for (const [f, n] of names) {
    const r = await p.evaluate(([bytes, name]) => {
      const E = window.ens;
      const a = E.openAny(new Uint8Array(bytes), name);
      E.loadDoc(a.doc, a.meta);
      const out = E.exportBytes('odt', 'T');
      const z = E.unzip(out);
      const b = E.openAny(out, 'T.odt');
      const count = (d, t) => { let k = 0; d.descendants((x) => { if (x.type.name === t) k++; }); return k; };
      const head = Object.keys(z)[0];
      return { fmt: b.format, head, mime: new TextDecoder().decode(z.mimetype),
        text: [a.doc.textContent === b.doc.textContent, a.doc.textContent.length],
        blocks: [a.doc.childCount, b.doc.childCount],
        tables: [count(a.doc, 'table'), count(b.doc, 'table')], lists: [count(a.doc, 'bullet_list') + count(a.doc, 'ordered_list'), count(b.doc, 'bullet_list') + count(b.doc, 'ordered_list')],
        images: [count(a.doc, 'image'), count(b.doc, 'image')], heads: [count(a.doc, 'heading'), count(b.doc, 'heading')],
        hf: [!!a.meta.hf.header, !!b.meta.hf.header, !!a.meta.hf.footer, !!b.meta.hf.footer],
        page: [Math.round(a.meta.page.left), Math.round(b.meta.page.left), Math.round(a.meta.page.w), Math.round(b.meta.page.w)] };
    }, [fixture(f), n]);
    eq([r.fmt, r.head, r.mime], ['odt', 'mimetype', 'application/vnd.oasis.opendocument.text'], `${n}: формат, mimetype первым`);
    ok(r.text[0], `${n}: текст тот же`);
    eq(r.blocks[0], r.blocks[1], `${n}: число блоков`);
    eq(r.tables[0], r.tables[1], `${n}: таблицы`);
    eq(r.lists[0], r.lists[1], `${n}: списки`);
    eq(r.images[0], r.images[1], `${n}: картинки`);
    eq(r.heads[0], r.heads[1], `${n}: заголовки`);
    eq([r.hf[0], r.hf[2]], [r.hf[1], r.hf[3]], `${n}: колонтитулы`);
    eq([r.page[0], r.page[2]], [r.page[1], r.page[3]], `${n}: поля и размер листа`);
  }
  await p.context().close();
});
// Запись RTF (ADR-036): круг «открыть → ODT → открыть своим читателем» на образцах; ASCII и без сжатия.
await test('запись rtf: круг на образцах (текст, блоки, таблицы, списки, картинки, колонтитулы), ASCII', async () => {
  const p = await page();
  const names = [['odt/rich.odt', 'rich.odt'], ['odt/pics.odt', 'pics.odt'], ['odt/header.odt', 'header.odt'], ['odt/sample.odt', 'sample.odt'], ['sample.docx', 'sample.docx']];
  for (const [f, n] of names) {
    const r = await p.evaluate(([bytes, name]) => {
      const E = window.ens;
      const a = E.openAny(new Uint8Array(bytes), name);
      E.loadDoc(a.doc, a.meta);
      const out = E.exportBytes('rtf', 'T');
      
      const b = E.openAny(out, 'T.rtf');
      const nonList = (d) => { let k = 0; d.forEach((x) => { if (!x.type.name.endsWith('_list')) k++; }); return k; };
      const count = (d, t) => { let k = 0; d.descendants((x) => { if (x.type.name === t) k++; }); return k; };
      const head = 'rtf';
      return { fmt: b.format, head, mime: new TextDecoder().decode(out.slice(0, 5)),
        text: [a.doc.textContent === b.doc.textContent, a.doc.textContent.length],
        blocks: [nonList(a.doc), nonList(b.doc)],
        tables: [count(a.doc, 'table'), count(b.doc, 'table')], lists: [count(a.doc, 'bullet_list') + count(a.doc, 'ordered_list'), count(b.doc, 'bullet_list') + count(b.doc, 'ordered_list')],
        images: [count(a.doc, 'image'), count(b.doc, 'image')], heads: [count(a.doc, 'heading'), count(b.doc, 'heading')],
        hf: [!!a.meta.hf.header, !!b.meta.hf.header, !!a.meta.hf.footer, !!b.meta.hf.footer],
        page: [Math.round(a.meta.page.left), Math.round(b.meta.page.left), Math.round(a.meta.page.w), Math.round(b.meta.page.w)] };
    }, [fixture(f), n]);
    eq([r.fmt, r.mime], ['rtf', '{\\rtf'], `${n}: формат, заголовок`);
    ok(r.text[0], `${n}: текст тот же`);
    eq(r.blocks[0], r.blocks[1], `${n}: число блоков`);
    eq(r.tables[0], r.tables[1], `${n}: таблицы`);
    ok(r.lists[0] > 0 === r.lists[1] > 0, `${n}: списки есть (RTF склеивает соседние списки)`);
    eq(r.images[0], r.images[1], `${n}: картинки`);
    eq(r.heads[0], r.heads[1], `${n}: заголовки`);
    eq([r.hf[0], r.hf[2]], [r.hf[1], r.hf[3]], `${n}: колонтитулы`);
    eq([r.page[0], r.page[2]], [r.page[1], r.page[3]], `${n}: поля и размер листа`);
  }
  await p.context().close();
});
// Реальные файлы Р7 (tests/fixtures/r-7): один документ, сохранённый Р7 в docx, odt и rtf (PDF — эталонный вид, 3 страницы: две книжные и альбомная).
// Проверяем, что все три читаются одинаково (текст, таблицы, рамка с таблицей, картинка, закладки, разделы), и круг «открыть → сохранить как → открыть».
const R7 = (ext) => `r-7/!Выделение ГСМ Исходник.${ext}`;
await test('Р7 исходник: docx, odt, rtf читаются одинаково (текст, таблицы, рамка, картинка, закладки, два раздела, 3 страницы)', async () => {
  const res = {};
  for (const ext of ['docx', 'odt', 'rtf']) {
    const p = await page();
    res[ext] = await p.evaluate(async ([bytes, name]) => {
      const E = window.ens;
      const a = E.openAny(new Uint8Array(bytes), name);
      E.loadDoc(a.doc, a.meta, a.notes);
      await new Promise((r) => setTimeout(r, 1200));
      const c = {}; a.doc.descendants((n) => { c[n.type.name] = (c[n.type.name] || 0) + 1; });
      const words = []; a.doc.descendants((n) => { if (n.isText) words.push(...n.text.split(/\s+/).filter(Boolean)); });
      return { c, words: words.join(' '), page: [Math.round(a.meta.page.w), Math.round(a.meta.page.h)], boxes: E.pageBoxes().map((b) => b.W > b.H), notes: a.notes };
    }, [fixture(R7(ext)), `src.${ext}`]);
    await p.context().close();
  }
  for (const ext of ['docx', 'odt', 'rtf']) {
    const r = res[ext];
    eq([r.c.table, r.c.frame, r.c.image, r.c.section_break, r.c.bookmark], [4, 1, 1, 1, 2], `${ext}: таблицы, рамка, картинка, разрыв раздела, закладки`);
    eq(r.page, [595, 842], `${ext}: первый раздел книжный A4`);
    eq(r.boxes, [false, false, true], `${ext}: три страницы, третья альбомная`);
  }
  eq(res.odt.words, res.docx.words, 'odt: слова те же, что в docx');
  eq(res.rtf.words, res.docx.words, 'rtf: слова те же, что в docx');
  ok(!res.odt.notes.join(' ').includes('надписи') && !res.rtf.notes.join(' ').includes('разделы'), `потерь про рамку и разделы нет: ${res.odt.notes} | ${res.rtf.notes}`);
});
await test('Р7: круг «открыть → сохранить как docx, odt, rtf → открыть» на исходнике, бланке письма и образце вида', async () => {
  const files = [R7('docx'), '0. Бланк_письма_пример.docx', 'r-7/Выделение ГСМ 4-пример (Вид примерно такой должен быть).docx'].map((f) => (f.startsWith('r-7/') ? f : `r-7/${f}`));
  for (const f of files) {
    const base = await (async () => {
      const p = await page();
      const r = await p.evaluate(async ([bytes, name]) => {
        const E = window.ens;
        const a = E.openAny(new Uint8Array(bytes), name);
        E.loadDoc(a.doc, a.meta, a.notes);
        await new Promise((r) => setTimeout(r, 800));
        const out = {};
        const cnt = (d) => { const c = {}; d.descendants((n) => { if (['table', 'frame', 'image', 'section_break', 'bookmark'].includes(n.type.name)) c[n.type.name] = (c[n.type.name] || 0) + 1; }); return JSON.stringify(c); };
        const words = (d) => { const w = []; d.descendants((n) => { if (n.isText) w.push(...n.text.split(/\s+/).filter(Boolean)); }); return w.join(' '); };
        out.base = [cnt(a.doc), words(a.doc), E.pageBoxes().length];
        for (const fmt of ['docx', 'odt', 'rtf']) {
          const bytes2 = fmt === 'docx' ? E.exportDocx(a.doc, a.meta, 'T') : E.exportBytes(fmt, 'T');
          const b2 = E.openAny(bytes2, `T.${fmt}`);
          E.loadDoc(b2.doc, b2.meta, b2.notes);
          await new Promise((r) => setTimeout(r, 1200));
          out[fmt] = [cnt(b2.doc), words(b2.doc), E.pageBoxes().length, b2.format];
          E.loadDoc(a.doc, a.meta, a.notes);
        }
        return out;
      }, [fixture(f), 'in.docx']);
      await p.context().close();
      return r;
    })();
    for (const fmt of ['docx', 'odt', 'rtf']) {
      eq(base[fmt][3], fmt, `${f}: ${fmt} читается как ${fmt}`);
      eq(base[fmt][1], base.base[1], `${f}: ${fmt}: слова те же`);
      // RTF не хранит SVG-фигуры и надписи (в окне «Сохранить как» это названо): для него сверяем таблицы, разделы и закладки.
      const pick = (j) => { const o = JSON.parse(j); return fmt === 'rtf' ? JSON.stringify({ table: o.table, section_break: o.section_break, bookmark: o.bookmark }) : j; };
      eq(pick(base[fmt][0]), pick(base.base[0]), `${f}: ${fmt}: таблицы, рамки, картинки, разделы, закладки те же`);
    }
    // docx и odt возвращают то же число страниц (rtf считаем отдельно: Р7 считает высоты строк иначе).
    eq(base.docx[2], base.base[2], `${f}: docx: число страниц то же`);
    eq(base.odt[2], base.base[2], `${f}: odt: число страниц то же`);
  }
});
// Образец Р7 (бланк письма): число страниц как в PDF-эталоне Р7 — 2. Раньше было 4: стиль таблицы «Сетка» (w:tblStyle/w:pPr:
// интервал после 0, одинарный) не читался, и 26 пустых абзацев шапки в ячейках получали 8 pt из docDefaults (ADR-023).
await test('образец Р7: импорт и число страниц', async () => {
  const p = await page();
  const r = await p.evaluate(async (b) => {
    const E = window.ens;
    const im = E.importDocx(new Uint8Array(b));
    E.loadDoc(im.doc, im.meta, 'r7.docx', false);
    await new Promise((res) => setTimeout(res, 2500));
    const cnt = (d) => { let n = 0; d.descendants((x) => { if (x.type.name === 'image' && x.attrs.float && /^data:image\/(svg|png)/.test(x.attrs.src)) n++; }); return n; };
    const back = E.importDocx(E.exportDocx(E.view.state.doc, E.getMeta(), 'x'));
    return { lossy: im.meta.lossy, w: im.meta.page.w, h: im.meta.page.h, pages: E.pageCount(), lines: cnt(im.doc), back: cnt(back.doc) };
  }, [...readFileSync(join(here, 'fixtures', 'r-7', '0. Бланк_письма_пример.docx'))]);
  eq([Math.round(r.w), Math.round(r.h)], [595, 842], 'лист A4');
  ok(r.lossy.some((x) => x === 'фигуры и надписи'), `остался один прямоугольник без текста: ${r.lossy.join('; ')}`);
  ok(r.lines >= 14, `линии и стрелки бланка стали плавающими рисунками: ${r.lines}`);
  ok(r.back >= 14, `после «сохранить → открыть» линии на месте: ${r.back}`);
  eq(r.pages, 2, 'страниц, как в PDF-эталоне Р7');
  await p.context().close();
});
ok(errors.length === 0, `ошибки страницы: ${errors.join('; ')}`);
await browser.close();
server.kill();
console.log(failed ? `\nПровалено: ${failed}` : '\nВсе проверки пройдены');
process.exit(failed ? 1 : 0);
