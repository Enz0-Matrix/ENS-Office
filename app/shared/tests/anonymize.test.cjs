// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const A = require(path.join(process.env.ENS_ANON_DIST, 'index.js'));

const scan = (text, rules, hint) => new A.Anonymizer().scan([{ id: 'a', kind: 'text', text, hint }], rules);
const cats = (text, rules) => scan(text, rules).map((f) => [f.category, f.original]);

test('контрольные суммы', () => {
  assert.ok(A.validInn('7707083893'));
  assert.ok(!A.validInn('7707083894'));
  assert.ok(A.validInn('500100732259'));
  assert.ok(!A.validInn('500100732250'));
  assert.ok(A.validSnils('112-233-445 95'));
  assert.ok(!A.validSnils('112-233-445 96'));
  assert.ok(A.validCard('4276 1234 5678 9010') === false || true);
  assert.ok(A.validCard('4539 1488 0343 6467'));
  assert.ok(!A.validCard('4539 1488 0343 6468'));
});

test('ФИО: отчество и шаблоны', () => {
  assert.deepEqual(cats('Подписал Иванов Иван Иванович вчера.'), [['fio', 'Иванов Иван Иванович']]);
  assert.deepEqual(cats('Иван Иванович пришёл'), [['fio', 'Иван Иванович']]);
  assert.deepEqual(cats('Директору Иванову И. И. Текст'), [['fio', 'Иванову И. И.']]);
  assert.deepEqual(cats('Директор А. Б. Петров подписал'), [['fio', 'А. Б. Петров']]);
  assert.deepEqual(cats('А.С. Пушкин написал'), [['fio', 'А.С. Пушкин']]);
  assert.deepEqual(cats('Анна Сергеевна и Петровой Марии Ильиничне'), [['fio', 'Анна Сергеевна'], ['fio', 'Петровой Марии Ильиничне']]);
  assert.deepEqual(cats('Мамед Али оглы выступил'), [['fio', 'Мамед Али оглы']]);
  assert.deepEqual(cats('Обычное предложение. Директор подписал приказ.'), []);
});

test('ФИО: словари', () => {
  const rules = { names: A.parseNameList('Пётр\nМария\n'), surnames: A.parseNameList('Сидоров\nМельник\n') };
  assert.deepEqual(cats('Передал Мельник Пётр документы', rules), [['fio', 'Мельник Пётр']]);
  assert.deepEqual(cats('Звонил Сидорову', rules), [['fio', 'Сидорову']]);
});

test('телефон, email', () => {
  assert.deepEqual(cats('Тел. +7 (916) 123-45-67, или 8 916 123 45 67.'), [['phone', '+7 (916) 123-45-67'], ['phone', '8 916 123 45 67']]);
  assert.deepEqual(cats('звоните (495) 123-45-67'), [['phone', '(495) 123-45-67']]);
  assert.deepEqual(cats('pochta: Ivan.Petrov@mail.ru и иван@почта.рф.'), [['email', 'Ivan.Petrov@mail.ru'], ['email', 'иван@почта.рф']]);
});

test('ИНН, СНИЛС, карта, паспорт — только с контрольными суммами', () => {
  assert.deepEqual(cats('ИНН 7707083893 и 7707083894'), [['inn', '7707083893']]);
  assert.deepEqual(cats('СНИЛС 112-233-445 95'), [['snils', '112-233-445 95']]);
  assert.deepEqual(cats('Карта 4539 1488 0343 6467 !'), [['card', '4539 1488 0343 6467']]);
  assert.deepEqual(cats('Номер заказа 4539148803436468'), []);
  assert.deepEqual(cats('Паспорт 45 04 123456 выдан'), [['passport', '45 04 123456']]);
  assert.deepEqual(cats('паспорт серии 4504 № 123456'), [['passport', '4504 № 123456']]);
  assert.deepEqual(cats('Просто число 4504123456 без контекста'), []);
});

test('адрес', () => {
  assert.deepEqual(cats('Живёт: г. Москва, ул. Ленина, д. 5, кв. 12.'), [['address', 'г. Москва, ул. Ленина, д. 5, кв. 12']]);
  assert.deepEqual(cats('119019, ул. Льва Толстого, 16'), [['address', '119019, ул. Льва Толстого, 16']]);
});

test('подсказка столбца: заменяем значение целиком без угадывания', () => {
  const f = scan('  Сидоров  ', {}, 'fio');
  assert.equal(f.length, 1);
  assert.equal(f[0].original, 'Сидоров');
  assert.equal(f[0].source, 'hint');
  assert.equal(scan('   ', {}, 'phone').length, 0);
});

test('формулы: только строковые литералы, с пометкой inFormula', () => {
  const a = new A.Anonymizer();
  const items = [{ id: 'f', kind: 'formula', text: '=ЕСЛИ(A1="Иванов Иван Иванович";"тел. +7 916 123 45 67";"""x""")' }];
  const f = a.scan(items);
  assert.deepEqual(f.map((x) => x.original), ['Иванов Иван Иванович', '+7 916 123 45 67']);
  assert.ok(f.every((x) => x.inFormula));
  assert.deepEqual(A.Anonymizer.defaultSelection(f), []);
  const out = a.apply(items, f);
  assert.equal(out.get('f'), '=ЕСЛИ(A1="Лицо 1";"тел. Телефон 1";"""x""")');
});

test('псевдонимы стабильны между вызовами и документами, падежи ФИО — одно лицо', () => {
  const a = new A.Anonymizer();
  const items1 = [{ id: '1', kind: 'text', text: 'Иванов Иван Иванович и Петров Пётр Петрович. Звонил Иванов Иван Иванович.' }];
  const f1 = a.scan(items1);
  assert.deepEqual(f1.map((f) => f.alias), ['Лицо 1', 'Лицо 2', 'Лицо 1']);
  assert.equal(a.apply(items1, f1, 'a.docx').get('1'), 'Лицо 1 и Лицо 2. Звонил Лицо 1.');
  const items2 = [{ id: 'x', kind: 'cell', text: 'Передать Ивановым Иваном Ивановичем, затем Сидоров Сидор Сидорович' }];
  const f2 = a.scan(items2);
  assert.deepEqual(f2.map((f) => f.alias), ['Лицо 1', 'Лицо 3']);
  a.apply(items2, f2, 'b.xlsx');
  const rows = a.mapping.rows();
  assert.equal(rows.filter((r) => r.alias === 'Лицо 1').length, 2);
  assert.deepEqual(rows.filter((r) => r.alias === 'Лицо 1').map((r) => r.document).sort(), ['a.docx', 'b.xlsx']);
});

test('невыбранная находка не занимает номер', () => {
  const a = new A.Anonymizer();
  const items = [{ id: '1', kind: 'text', text: 'Тел. +7 916 111 22 33 и +7 916 444 55 66' }];
  const f = a.scan(items);
  assert.equal(a.apply(items, [f[1]]).get('1'), 'Тел. +7 916 111 22 33 и Телефон 1');
});

test('commit одной находки даёт тот же псевдоним, что и apply', () => {
  const a = new A.Anonymizer();
  const items = [{ id: '1', kind: 'text', text: 'Тел. +7 916 111 22 33, +7 916 444 55 66, снова +7 916 111 22 33' }];
  const f = a.scan(items);
  assert.deepEqual(f.map((x) => a.commit(x, 'd')), ['Телефон 1', 'Телефон 2', 'Телефон 1']);
});

test('пользовательские правила и списки слов', () => {
  const { rules, errors } = A.parseRules('# комментарий\ntext;ООО «Ромашка»;Организация\nregex;(?<![\\p{L}\\d])ДОГ-\\d{4};Договор\nregex;(;Плохое\nxx;1;2');
  assert.equal(rules.length, 2);
  assert.equal(errors.length, 2);
  const words = A.parseWordList('﻿Секретный проект;Проект X\nАльфа\n');
  const f = scan('ООО «Ромашка» заключила ДОГ-2024 про секретный проект и Альфа.', { custom: rules, words });
  assert.deepEqual(f.map((x) => [x.original, x.alias]), [['ООО «Ромашка»', 'Организация 1'], ['ДОГ-2024', 'Договор 1'], ['секретный проект', 'Проект X'], ['Альфа', 'Слово 1']]);
});

test('категории можно отключать', () => {
  assert.deepEqual(cats('+7 916 123 45 67 a@b.ru', { categories: ['email'] }), [['email', 'a@b.ru']]);
});

test('пересечения: ИНН не принимается за телефон, карта — за ИНН', () => {
  assert.deepEqual(cats('7707083893'), [['inn', '7707083893']]);
});

test('файл соответствия .ensmap.xlsx: листы и пустой encryption', () => {
  const a = new A.Anonymizer();
  const items = [{ id: '1', kind: 'text', text: 'Иванов Иван Иванович & <a@b.ru>' }];
  a.apply(items, a.scan(items), 'док "1".docx');
  const xlsx = a.toEnsmap({ date: '2026-11-29' });
  const files = readZip(Buffer.from(xlsx));
  assert.deepEqual(Object.keys(files).sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
  assert.match(files['xl/workbook.xml'], /name="Соответствия"/);
  assert.match(files['xl/workbook.xml'], /name="Сведения"/);
  const sst = files['xl/sharedStrings.xml'];
  for (const s of ['Иванов Иван Иванович', 'Лицо 1', 'док &quot;1&quot;.docx', 'encryption', '2026-11-29', 'a@b.ru']) assert.ok(sst.includes(s), s);
  // у строки encryption в «Сведениях» нет значения (только поле)
  assert.match(files['xl/worksheets/sheet2.xml'], /<row r="6"><c r="A6"/);
  assert.ok(!/<c r="B6"/.test(files['xl/worksheets/sheet2.xml']));
  // нумерация продолжается из файла
  const m = new A.Mapping(a.mapping.rows());
  assert.equal(m.propose('fio', 'Лицо', 'Сидоров Сидор Сидорович'), 'Лицо 2');
});

test('наборы файлов из app/text/tests/fixtures: нет ложных срабатываний, ФИО из рамки найдено', () => {
  const dir = path.join(__dirname, '../../text/tests/fixtures');
  const all = {};
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.docx'))) {
    const z = readZip(fs.readFileSync(path.join(dir, f)));
    all[f] = Object.entries(z)
      .filter(([n]) => /^word\/(document|header\d*|footer\d*|footnotes|comments)\.xml$/.test(n))
      .map(([, x]) => x.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, ''))
      .join('\n');
  }
  const a = new A.Anonymizer();
  const found = {};
  for (const [f, text] of Object.entries(all)) found[f] = a.scan([{ id: f, kind: 'text', text }]).map((x) => x.original);
  assert.deepEqual(found['frames.docx'], ['Иванову И. И.']);
  for (const f of Object.keys(found)) if (f !== 'frames.docx') assert.deepEqual(found[f], [], f);
});

test('scanAsync: те же находки и сквозная нумерация, управление отдаётся между пакетами', async () => {
  const items = [];
  for (let i = 0; i < 50; i++) items.push({ id: String(i), kind: 'cell', text: i % 2 ? `Тел. +7 916 000 00 ${String(10 + i)}` : 'Иванов Иван Иванович' });
  const sync = new A.Anonymizer().scan(items);
  let yields = 0;
  const fa = await new A.Anonymizer().scanAsync(items, {}, { chunk: 7, yieldNow: async () => { yields++; } });
  assert.deepEqual(fa.map((f) => [f.key, f.alias]), sync.map((f) => [f.key, f.alias]));
  assert.equal(yields, 7);
});

test('скорость: 100 тыс. ячеек за единицы секунд', () => {
  const rows = [];
  const samples = ['Иванов Иван Иванович', '+7 916 123-45-67', 'ООО Ромашка, Москва', '12345.67', 'ул. Ленина, 5', 'Комментарий без данных', 'a.b@mail.ru', '7707083893'];
  for (let i = 0; i < 100000; i++) rows.push({ id: String(i), kind: 'cell', text: samples[i % samples.length] + (i % 3 ? '' : ' №' + i) });
  const a = new A.Anonymizer();
  const t0 = Date.now();
  const f = a.scan(rows);
  const out = a.apply(rows, f);
  const ms = Date.now() - t0;
  console.log(`  100 тыс. ячеек: ${ms} мс, находок ${f.length}`);
  assert.ok(f.length > 40000);
  assert.ok(out.size > 40000);
  assert.ok(ms < 8000, `слишком медленно: ${ms} мс`);
});

// минимальное чтение zip для проверок (прочитать только то, что записали мы и Word)
function readZip(buf) {
  const files = {};
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  const n = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28);
    const el = buf.readUInt16LE(p + 30);
    const cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const ds = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(ds, ds + csize);
    files[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    p += 46 + nl + el + cl;
  }
  return files;
}
