// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: документы из макроса без Word. Шаблон .docx собирается здесь же. Запуск: node tests/vba-word.mjs
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';
import { ExcelContext, excelHost } from '../src/vba/excel.ts';
import { paragraphs, textOf, setParagraph, insertAfter } from '../src/vba/docx-paragraphs.ts';
import { documentPath } from '../src/vba/word.ts';
import { readDoc } from '../src/vba/doc-to-docx.ts';
import { readFileSync } from 'node:fs';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

const p = (text, pPr = '') => `<w:p w14:paraId="1">${pPr}<w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r></w:p>`;
const xml = `<w:document><w:body>${p('Приказ', '<w:pPr><w:jc w:val="center"/></w:pPr>')}<w:p/>${p('КАФЕДРА &amp; группа')}<w:tbl><w:tr><w:tc>${p('в таблице')}</w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>`;
const texts = (x) => paragraphs(x).map((a) => textOf(x.slice(a.start, a.end)));
ok(texts(xml).join('|') === 'Приказ||КАФЕДРА & группа|в таблице', `абзацы: ${texts(xml).join('|')}`);
const set = setParagraph(xml, 2, 'КАФЕДРА:\tКЭЛТ <1>\r\n');
ok(texts(set)[2] === 'КАФЕДРА:\tКЭЛТ <1>' && set.includes('&lt;1&gt;') && set.includes('<w:tab/>') && set.includes('<w:rPr><w:b/></w:rPr>') && texts(set).length === 4, `замена: ${texts(set)[2]}`);
const added = insertAfter(xml, 0, '1. Иванов\r\n2. Петров\r\n');
ok(texts(added).join('|') === 'Приказ|1. Иванов|2. Петров||КАФЕДРА & группа|в таблице', `вставка: ${texts(added).join('|')}`);
ok((added.match(/w:jc w:val="center"/g) ?? []).length === 3, 'новые абзацы оформлены как исходный');
ok(documentPath('C:\\a\\Приказ.doc', '/home/u/b.xlsm') === 'C:/a/Приказ.docx' && documentPath('C:\\a\\x', 'C:\\a\\b.xlsm') === 'C:\\a\\x.docx', 'пути');

/** Прогон макроса с «диском» в памяти. */
function run(body, files, deny = false) {
  const model = { pauseEvaluation() {}, resumeEvaluation() {}, evaluate() {}, getWorksheetsProperties: () => [{ name: 'Лист1' }] };
  const told = [];
  const ctx = new ExcelContext(model, { bookPath: '/d/книга.xlsm', workbookName: 'книга.xlsm', notify: (t) => told.push(t) });
  const it = new Interpreter([parseModule(`Sub T()\n${body}\nEnd Sub`)], excelHost(ctx));
  const gen = it.run('T');
  let step = gen.next();
  let error = 0;
  try {
    while (!step.done) {
      const q = step.value;
      let answer = 0;
      if (q.type === 'file' && q.op === 'load') { if (deny) answer = 70; else if (!files[q.path]) answer = 53; else q.deliver(files[q.path]); }
      else if (q.type === 'file' && q.op === 'write') { files[q.path] = q.bytes; q.done(); }
      step = gen.next(answer);
    }
  } catch (e) { error = e.number; }
  return { told, error };
}
const template = () => zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8(xml), 'word/styles.xml': strToU8('<styles/>') });
const macro = `Set wa = CreateObject("Word.Application")
wa.Visible = True
Set wd = wa.Documents.Open(Replace(ThisWorkbook.FullName, ThisWorkbook.Name, "Шаблоны\\Приказ.docx"))
wd.SaveAs Replace(ThisWorkbook.FullName, ThisWorkbook.Name, "Приказы\\Приказ 1.doc")
wd.paragraphs(1).Range.InsertAfter "1. Иванов" & vbNewLine
wd.paragraphs(3).Range.Text = "пусто" & vbNewLine
wd.Save`;
let files = { '/d/Шаблоны/Приказ.docx': template() };
const before = files['/d/Шаблоны/Приказ.docx'];
let r = run(macro, files);
const made = files['/d/Приказы/Приказ 1.docx'];
const body = made ? strFromU8(unzipSync(made)['word/document.xml']) : '';
ok(!r.error && texts(body).join('|') === 'Приказ|1. Иванов|пусто|КАФЕДРА & группа|в таблице', `документ: ${r.error} ${texts(body).join('|')}`);
ok(made && unzipSync(made)['word/styles.xml'] && files['/d/Шаблоны/Приказ.docx'] === before && r.told.length === 2, `стили на месте, шаблон цел: ${r.told.length}`);
r = run(macro, {});
ok(r.error === 53 && r.told[0].includes('не открыт'), `нет шаблона: ${r.error} ${r.told}`);
r = run(macro, { '/d/Шаблоны/Приказ.docx': template() }, true);
ok(r.error === 70, `доступ запрещён: ${r.error}`);
r = run('Set wd = CreateObject("Word.Application").Documents.Open("/d/a.docx")\nwd.Save', { '/d/a.docx': template() });
ok(r.error === 70, `Save без SaveAs не перезаписывает шаблон: ${r.error}`);
r = run('Set wd = CreateObject("Word.Application").Documents.Open("/d/a.docx")\nwd.SaveAs "/d/A.DOCX"', { '/d/a.docx': template() });
ok(r.error === 70, `SaveAs поверх шаблона запрещён: ${r.error}`);

// Старый .doc (сделан здесь же LibreOffice из своего текста): читается напрямую, сохраняется в .docx.
const old = new Uint8Array(readFileSync(new URL('./macros/template.doc', import.meta.url)));
const read = readDoc(old);
const plain = read.map((x) => x.runs.map((r) => r.text).join(''));
ok(plain.join('|') === 'ПРИКАЗ|№\tФамилия|Курсив|Директор', `абзацы .doc: ${plain.join('|')}`);
ok(read[0].props.align === 'center' && read[0].runs[0].props.bold && read[0].runs[0].props.size === 32 && read[2].runs[0].props.italic && read[1].props.tabs?.[0][0] === 1440, `оформление .doc: ${JSON.stringify(read.map((x) => [x.props, x.runs[0]?.props]))}`);
files = { '/d/Ш.doc': old };
r = run('Set wd = CreateObject("Word.Application").Documents.Open("/d/Ш.doc")\nwd.paragraphs(3).Range.InsertAfter "1. Иванов" & vbNewLine\nwd.SaveAs "/d/Приказ.doc"', files);
const out = files['/d/Приказ.docx'] ? strFromU8(unzipSync(files['/d/Приказ.docx'])['word/document.xml']) : '';
ok(!r.error && texts(out).join('|') === 'ПРИКАЗ|№\tФамилия|Курсив|1. Иванов|Директор' && out.includes('w:val="center"') && r.told[0].includes('.doc'), `из .doc: ${r.error} ${texts(out).join('|')}`);
ok(files['/d/Ш.doc'] === old, 'старый шаблон не тронут');
let message = '';
try { readDoc(old.slice(0, 2000)); } catch (e) { message = e.message; }
ok(message.length > 0, `обрезанный файл даёт ошибку: ${message}`);

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
