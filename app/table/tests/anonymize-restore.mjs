// SPDX-License-Identifier: AGPL-3.0-or-later
// «Вернуть исходные данные» (ADR-032): круг «обезличить → вернуть» на настоящем движке: ФИО, телефоны, формулы со строками,
// имя листа, примечания; «Лицо 1» против «Лицо 10»; изменённые формы и чужие псевдонимы; файл соответствия, пересохранённый со сжатием;
// не тот файл; исходная (обезличенная) книга не меняется.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/anonymize-restore.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// 1. Исходная книга: 11 разных людей (чтобы были «Лицо 1» и «Лицо 10»), телефоны, формула со строкой, имя листа, примечание.
const prep = await page.evaluate(async () => {
  const E = await import('/src/engine.ts'), B = await import('/src/anonymize-book.ts'), A = await import('/src/anonymize-engine.ts');
  const m = window.__ens.model();
  const first = ['Иван', 'Пётр', 'Сергей', 'Андрей', 'Олег', 'Максим', 'Роман', 'Артём', 'Виктор', 'Глеб', 'Денис'];
  const sur = ['Иванов', 'Петров', 'Сидоров', 'Кузнецов', 'Смирнов', 'Попов', 'Волков', 'Соколов', 'Лебедев', 'Козлов', 'Новиков'];
  const pat = ['Иванович', 'Петрович', 'Сергеевич', 'Андреевич', 'Олегович', 'Максимович', 'Романович', 'Артёмович', 'Викторович', 'Глебович', 'Денисович'];
  const names = sur.map((s, i) => `${s} ${first[i]} ${pat[i]}`);
  names.forEach((n, i) => m.setUserInput(0, i + 1, 1, n));
  m.setUserInput(0, 1, 2, '8 912 345-67-89');
  m.setUserInput(0, 2, 2, `Встреча: ${names[10]} и ${names[0]}`);
  m.setUserInput(0, 3, 2, `=ЕСЛИ(A3="${names[2]}";"да";"нет")`);
  m.setUserInput(0, 4, 2, '123456'); // обычное число остаётся числом
  m.setComment(0, 1, 1, `Звонил ${names[3]}`, 'Автор');
  m.evaluate();
  const original = [];
  for (let r = 1; r <= 11; r++) for (let c = 1; c <= 2; c++) original.push(m.getCellContent(0, r, c));
  const items = B.collectItems(m, { mode: { by: 'values' }, extras: true, headerRows: 0 });
  const an = new A.Anonymizer();
  const findings = an.scan(items.map((i) => ({ id: i.id, kind: i.kind, text: i.text, hint: i.hint, inFormula: i.inFormula })));
  const final = findings.map((f) => ({ ...f, alias: an.commit(f, 'Тест.xlsx') }));
  const res = B.buildAnonymized(m, items, final, new Set(final.map((f) => f.key)));
  const ensmap = an.toEnsmap({ program: 'тест' });
  window.__anon = E.openXlsx(res.xlsx, 'a.xlsx', 'ru');
  window.__ensmap = ensmap;
  window.__orig = original;
  const a = window.__anon;
  return { count: findings.length, anonCells: [1, 2, 10, 11].map((r) => a.getCellContent(0, r, 1)), f: a.getCellContent(0, 3, 2), note: a.getComments(0)[0]?.text };
});
ok(prep.count >= 14, `обезличено находок: ${prep.count}`);
ok(prep.anonCells.every((c) => /^Лицо \d+$/.test(c)), `в обезличенной книге псевдонимы: ${prep.anonCells.join(', ')}`);
ok(prep.anonCells.some((c) => c === 'Лицо 10') || prep.anonCells.some((c) => c === 'Лицо 11'), 'есть «Лицо 10» и больше (проверка границ слов)');

// 2. Окно: выбрать файл соответствия, список, создать копию.
const open = (name = 'Тест (обезличено).ensmap.xlsx', bytesExpr = 'window.__ensmap') => page.evaluate(async ([name, expr]) => {
  const R = await import('/src/anonymize-restore-ui.ts');
  window.__saved = null; window.__toast = '';
  R.openRestore({
    model: () => window.__anon, title: () => 'Тест (обезличено)', pickFile: async () => ({ name, bytes: eval(expr) }),
    save: async (files) => { window.__saved = files.map((f) => ({ name: f.name, bytes: Array.from(f.bytes) })); return files.map((f) => f.name); }, toast: (t) => { window.__toast = t; }, focus: () => {},
  });
}, [name, bytesExpr]);
await open();
const modal = page.locator('#recovery .modal');
ok(await modal.locator('h2').innerText() === 'Вернуть исходные данные', 'окно открылось');
ok(/новый файл/.test(await modal.innerText()) && /не меняются/.test(await modal.innerText()), 'сказано, что исходный файл не меняется');
const before = await page.evaluate(() => { const a = window.__anon; return [1, 2, 3].map((r) => a.getCellContent(0, r, 1)).concat(a.getCellContent(0, 3, 2)); });
await modal.getByRole('button', { name: 'Выбрать файл соответствия…' }).click();
await page.waitForSelector('#recovery details');
const h2 = await modal.locator('h2').innerText();
ok(/Найдено псевдонимов: \d+/.test(h2), `список найден: ${h2}`);
ok(/Лицо/.test(await modal.innerText()) && /Телефон/.test(await modal.innerText()), 'группы Лицо и Телефон');
await modal.getByRole('button', { name: 'Создать копию…' }).click();
await page.waitForFunction(() => window.__saved);
const name = await page.evaluate(() => window.__saved[0].name);
ok(name === 'Тест (восстановлено).xlsx', `имя файла: ${name}`);
ok(/снова персональные данные/.test(await modal.innerText()) && /не менялась/.test(await modal.innerText()), 'итог: предупреждение и «открытая книга не менялась»');

// 3. Сверка с исходной книгой.
const cmp = await page.evaluate(async () => {
  const E = await import('/src/engine.ts');
  const r = E.openXlsx(new Uint8Array(window.__saved[0].bytes), 'r.xlsx', 'ru');
  const got = [];
  for (let rr = 1; rr <= 11; rr++) for (let c = 1; c <= 2; c++) got.push(r.getCellContent(0, rr, c));
  const a = window.__anon;
  return { got, orig: window.__orig, note: r.getComments(0)[0]?.text, anonAfter: [1, 2, 3].map((x) => a.getCellContent(0, x, 1)).concat(a.getCellContent(0, 3, 2)), cellType: r.getCellType(0, 4, 2) };
});
const bad = cmp.got.map((g, i) => (g === cmp.orig[i] ? null : `#${i}: «${g}» вместо «${cmp.orig[i]}»`)).filter(Boolean);
ok(bad.length === 0, `все ячейки совпали с исходной книгой${bad.length ? ': ' + bad.join('; ') : ''}`);
ok(/Звонил Андреев|Звонил [А-Я]/.test(cmp.note) && !/Лицо/.test(cmp.note), `примечание возвращено: ${cmp.note}`);
ok(JSON.stringify(cmp.anonAfter) === JSON.stringify(before), 'обезличенная книга после возврата не изменилась');
ok(cmp.cellType === 1, 'обычное число осталось числом');

// 4. Изменённые формы и чужие псевдонимы.
await page.evaluate(() => { const a = window.__anon; a.setUserInput(0, 20, 1, 'Привет Лицу 1 и Лицо 99, а также лицо 1'); });
await open();
await modal.getByRole('button', { name: 'Выбрать файл соответствия…' }).click();
await page.waitForSelector('#recovery details');
const txt = await modal.innerText();
ok(/Изменённые формы \(1\)/.test(txt), 'изменённая форма «Лицу 1» показана отдельно');
ok(/Нет в файле соответствия \(1\)/.test(txt), 'чужой псевдоним «Лицо 99» показан отдельно');
ok(/регистр изменён/.test(await modal.innerHTML().then((h) => h.replace(/<[^>]+>/g, ''))), 'у «лицо 1» отмечен изменённый регистр');
await modal.getByRole('button', { name: 'Создать копию…' }).click();
await page.waitForFunction(() => window.__saved);
const edited = await page.evaluate(async () => { const E = await import('/src/engine.ts'); return E.openXlsx(new Uint8Array(window.__saved[0].bytes), 'r.xlsx', 'ru').getCellContent(0, 20, 1); });
ok(/Лицу 1/.test(edited) && /Лицо 99/.test(edited) && !/лицо 1/.test(edited), `изменённая форма и чужой псевдоним не тронуты, «лицо 1» возвращено: ${edited}`);
await page.evaluate(() => { window.__anon.setUserInput(0, 20, 1, ''); });

// 5. Файл соответствия, пересохранённый со сжатием (Excel, Р7-Офис).
const packed = await page.evaluate(async () => {
  const { readZip } = await import('/@fs/home/user/ENS-Office/app/shared/src/anonymize/zip.ts');
  const files = await readZip(window.__ensmap);
  const enc = new TextEncoder();
  const parts = [], central = [];
  let off = 0;
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  for (const [name, data] of files) {
    const cs = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const comp = new Uint8Array(await new Response(cs).arrayBuffer());
    const nm = enc.encode(name);
    const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 8, true); lh.setUint32(14, crc(data), true); lh.setUint32(18, comp.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(lh.buffer), nm, comp);
    const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(10, 8, true); ch.setUint32(16, crc(data), true); ch.setUint32(20, comp.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), nm);
    off += 30 + nm.length + comp.length;
  }
  const cd = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.size, true); end.setUint16(10, files.size, true); end.setUint32(12, cd, true); end.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  window.__ensmapDeflate = out;
  return out.length;
});
ok(packed > 0, 'собрана копия файла соответствия со сжатием (deflate)');
await open('со сжатием.xlsx', 'window.__ensmapDeflate');
await modal.getByRole('button', { name: 'Выбрать файл соответствия…' }).click();
await page.waitForSelector('#recovery details', { timeout: 8000 });
ok(/Найдено псевдонимов: \d+/.test(await modal.locator('h2').innerText()), 'файл со сжатием читается');
await modal.getByRole('button', { name: 'Отмена' }).click();

// 6. Не тот файл и пустые данные: понятная ошибка, ничего не меняется.
await open('мусор.xlsx', 'new Uint8Array([1,2,3,4,5])');
await modal.getByRole('button', { name: 'Выбрать файл соответствия…' }).click();
await page.waitForFunction(() => /Не удалось прочитать/.test(document.querySelector('#recovery .modal')?.textContent ?? ''));
ok(/Не удалось прочитать файл соответствия/.test(await modal.innerText()), 'не xlsx: понятная ошибка');
ok(await page.evaluate(() => window.__saved === null), 'при ошибке ничего не записано');
await page.evaluate(() => { document.getElementById('recovery').hidden = true; });
// Книга без псевдонимов из этого файла (чистая книга).
await page.evaluate(async () => { const E = await import('/src/engine.ts'); window.__anon = E.newWorkbook('ru'); window.__anon.setUserInput(0, 1, 1, 'обычный текст'); });
await page.evaluate(() => { document.getElementById('recovery').hidden = true; });
await open();
await modal.getByRole('button', { name: 'Выбрать файл соответствия…' }).click();
await page.waitForSelector('#recovery h2');
await page.waitForTimeout(400);
const lastTxt = await modal.innerText();
ok(/нет псевдонимов из этого файла/.test(lastTxt), `в книге нет псевдонимов: так и сказано (${lastTxt.slice(0, 160).replace(/\n/g, ' ')})`);
ok(await modal.getByRole('button', { name: 'Создать копию…' }).isDisabled(), 'кнопка «Создать копию…» недоступна без замен');

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
