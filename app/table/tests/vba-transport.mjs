// SPDX-License-Identifier: AGPL-3.0-or-later
// Транспортный пример (tests/macros/transport): макрос из книги на настоящем движке и ведомость из шаблона.
// Запуск: в app/table — npm run engine, затем node tests/vba-transport.mjs
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import init, { Model } from '../src/engine-pkg/engine.js';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';
import { ExcelContext, excelHost } from '../src/vba/excel.ts';
import { paragraphs, textOf } from '../src/vba/docx-paragraphs.ts';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
const at = (name) => new URL(`./macros/transport/${name}`, import.meta.url);
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

const model = Model.fromXlsx(new Uint8Array(readFileSync(at('Топливо.xlsm'))), 'Топливо', 'ru', 'Europe/Moscow', 'ru');
const files = { '/d/Ведомость-шаблон.docx': new Uint8Array(readFileSync(at('Ведомость-шаблон.docx'))) };
const ctx = new ExcelContext(model, { bookPath: '/d/Топливо.xlsm', workbookName: 'Топливо.xlsm', workbookPath: '/d' });
const it = new Interpreter([parseModule(readFileSync(at('FuelReport.bas'), 'utf8'), 'FuelReport')], excelHost(ctx));
ctx.begin();
const messages = [];
const gen = it.run('ВедомостьВWord');
let step = gen.next();
while (!step.done) {
  const q = step.value;
  ctx.fresh();
  let answer = 0;
  if (q.type === 'msgbox') { messages.push(q.text); answer = 1; }
  else if (q.type === 'file' && q.op === 'load') { if (files[q.path]) q.deliver(files[q.path]); else answer = 53; }
  else if (q.type === 'file' && q.op === 'write') { files[q.path] = q.bytes; q.done(); }
  step = gen.next(answer);
}
ctx.end();

const cell = (s, r, c) => model.getFormattedCellValue(s, r, c);
ok(messages.join() === 'Расчёт готов. Рейсов: 6', `сообщение: ${messages}`);
ok(cell(0, 2, 8) === '40,60' && /2\s533,44/.test(cell(0, 2, 9)), `первый рейс: ${cell(0, 2, 8)} ${cell(0, 2, 9)}`);
ok(cell(1, 2, 1) === 'Иванов И.И.' && cell(1, 2, 2) === '470' && cell(1, 6, 1) === 'Всего' && cell(1, 6, 2) === '1700', `итоги: ${[cell(1, 2, 1), cell(1, 2, 2), cell(1, 6, 2)]}`);
const made = files['/d/Ведомость.docx'];
const xml = made ? strFromU8(unzipSync(made)['word/document.xml']) : '';
const text = paragraphs(xml).map((p) => textOf(xml.slice(p.start, p.end)));
ok(text.length === 10 && /^Составлена \d\d\.\d\d\.\d{4}$/.test(text[1]) && text[3].startsWith('1. Иванов И.И.: 470 км, 68,15 л') && text[6].startsWith('4. Тонистарков') && /^Всего: 411,90 л на сумму 27434,28/.test(text[8]) && text[9].startsWith('Составил'), `ведомость: ${JSON.stringify(text)}`);

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
