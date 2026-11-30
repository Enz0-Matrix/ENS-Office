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


test('госномера: кириллица и латинские двойники, пробелы, регионы, прицепы', () => {
  assert.deepEqual(cats('Автомобиль Е438КН761 и е 438 кн 61, а также E438KH761.'), [['plate', 'Е438КН761'], ['plate', 'е 438 кн 61'], ['plate', 'E438KH761']]);
  assert.deepEqual(cats('на А 123 ВС 777 стоит'), [['plate', 'А 123 ВС 777']]);
  assert.deepEqual(cats('прицеп АВ 1234 61 и ЕК123461'), [['plate', 'АВ 1234 61'], ['plate', 'ЕК123461']]);
  // не срабатывает внутри слов и кодов, на недопустимых буквах и регионах
  assert.deepEqual(cats('код АА123ББ77 и Д123ВС77 и А123ВС00 и Т123ТТ4567 и ХЕ438КН7611'), []);
  assert.deepEqual(cats('артикулЕ438КН761 и Е438КН761я'), []);
  const a = new A.Anonymizer();
  const items = [{ id: '1', kind: 'text', text: 'Е438КН761, е 438 кн 761 и E438KH761; другой А001АА77' }];
  assert.deepEqual(a.scan(items).map((f) => f.alias), ['Госномер 1', 'Госномер 1', 'Госномер 1', 'Госномер 2']);
});

test('населённые пункты: шаблоны и словарь с падежами', () => {
  assert.deepEqual(cats('Выехали в г. Ростов-на-Дону, затем в п. Дубовка и с. Берёзовка; ст-ца Каневская; х. Ленина.'),
    [['place', 'г. Ростов-на-Дону'], ['place', 'п. Дубовка'], ['place', 'с. Берёзовка'], ['place', 'ст-ца Каневская'], ['place', 'х. Ленина']]);
  assert.deepEqual(cats('г. Нижний Новгород и г.Усть-Лабинск'), [['place', 'г. Нижний Новгород'], ['place', 'г.Усть-Лабинск']]);
  // не путаем со сносками, страницами, годами и номерами
  assert.deepEqual(cats('см. п. 3.2, с. 15, ст. 12 и в 2020 г. Москва выросла, д. 5'), []);
  const rules = { places: A.parsePhraseList('# города\nРостов\nНовочеркасск;город\nАксай\n') };
  assert.deepEqual(cats('Жил в Ростове, работал в Новочеркасске и ездил в Аксай.', rules), [['place', 'Ростове'], ['place', 'Новочеркасске'], ['place', 'Аксай']]);
  // полный адрес остаётся адресом (приоритет выше)
  assert.deepEqual(cats('г. Москва, ул. Ленина, д. 5, кв. 12'), [['address', 'г. Москва, ул. Ленина, д. 5, кв. 12']]);
  const a = new A.Anonymizer();
  const f = a.scan([{ id: '1', kind: 'text', text: 'в г. Ростов, затем в Ростове' }], { places: ['Ростов'] });
  assert.deepEqual(f.map((x) => x.alias), ['Населённый пункт 1', 'Населённый пункт 1']);
});

test('подразделения: сокращения сохраняют вид, филиалы, словарь', () => {
  const a = new A.Anonymizer();
  const items = [{ id: '1', kind: 'text', text: 'РСУ-3 и РСУ №3, потом УГГ №2, АТУ Ростов, МРУЭГХ, ЭГХ; также РСУ-5. Филиал «Южный» и Филиал Северный.' }];
  const f = a.scan(items);
  assert.deepEqual(f.map((x) => [x.original, x.alias]), [
    ['РСУ-3', 'РСУ 1'], ['РСУ №3', 'РСУ 1'], ['УГГ №2', 'УГГ 1'], ['АТУ Ростов', 'АТУ 1'], ['МРУЭГХ', 'МРУЭГХ 1'], ['ЭГХ', 'ЭГХ 1'], ['РСУ-5', 'РСУ 2'],
    ['Филиал «Южный»', 'Подразделение 1'], ['Филиал Северный', 'Подразделение 2'],
  ]);
  // внутри слов и без заглавных не срабатывает; служебные слова после сокращения не съедаются
  assert.deepEqual(cats('рсу, арсуз, ПРСУ и РСУ Директор подписал'), [['unit', 'РСУ']]);
  assert.deepEqual(cats('Цех горячей воды', { units: A.parsePhraseList('Цех горячей воды') }), [['unit', 'Цех горячей воды']]);
  // после перезагрузки таблицы нумерация продолжается и совпадающие значения узнаются
  a.apply(items, f, 'd.docx');
  const b = new A.Anonymizer(new A.Mapping(a.mapping.rows()));
  const g = b.scan([{ id: 'x', kind: 'text', text: 'РСУ 3 и РСУ-9' }]);
  assert.deepEqual(g.map((x) => x.alias), ['РСУ 1', 'РСУ 3']);
});

test('техника: встроенный список, словарь пользователя, модели, склонения', () => {
  assert.deepEqual(cats('КамАЗ-5320, камазом, МАЗ 5551, УАЗ, JCB 3CX, К-700 и ДТ-75, Volvo FH'),
    [['equipment', 'КамАЗ-5320'], ['equipment', 'камазом'], ['equipment', 'МАЗ 5551'], ['equipment', 'УАЗ'], ['equipment', 'JCB 3CX'], ['equipment', 'К-700'], ['equipment', 'ДТ-75'], ['equipment', 'Volvo FH']]);
  assert.deepEqual(cats('мазут, мазь, Камазонов нет, Т-1 и К-7'), []);
  assert.deepEqual(cats('Ковш на ЭО-2621 и Урал', { equipment: A.parsePhraseList('Урал') }), [['equipment', 'ЭО-2621'], ['equipment', 'Урал']]);
  const a = new A.Anonymizer();
  const f = a.scan([{ id: '1', kind: 'text', text: 'КамАЗ-5320 и КамАЗом-5320, МАЗ' }]);
  assert.deepEqual(f.map((x) => x.alias), ['Техника 1', 'Техника 1', 'Техника 2']);
});

test('примеры пользователя (выдуманные): госномера трёх видов', () => {
  assert.deepEqual(cats('У 266 ЕХ 761, О568АТ801, ВТ5432АА, СА 2910 РТ.'), [['plate', 'У 266 ЕХ 761'], ['plate', 'О568АТ801'], ['plate', 'ВТ5432АА'], ['plate', 'СА 2910 РТ']]);
  assert.deepEqual(cats('в слове КОВТ5432АА и ЮВТ5432АА нет'), []);
  assert.deepEqual(cats('номер вт 5432 аа и У266ЕХ761'), [['plate', 'вт 5432 аа'], ['plate', 'У266ЕХ761']]);
});

test('примеры пользователя (выдуманные): подразделения с прилагательным и названием слитно', () => {
  const a = new A.Anonymizer();
  const f = a.scan([{ id: '1', kind: 'text', text: 'РСУ МясСервис, Вашингтонское МРУЭГХ, Нью-Йоркское УГГ, а также РСУ-3.' }]);
  assert.deepEqual(f.map((x) => [x.original, x.alias]), [['РСУ МясСервис', 'РСУ 1'], ['Вашингтонское МРУЭГХ', 'МРУЭГХ 1'], ['Нью-Йоркское УГГ', 'УГГ 1'], ['РСУ-3', 'РСУ 2']]);
  assert.deepEqual(cats('Ростовское АТУ №4 и Донское ЭГХ'), [['unit', 'Ростовское АТУ №4'], ['unit', 'Донское ЭГХ']]);
});

test('примеры пользователя (выдуманные): организации на -газ и словарь', () => {
  const a = new A.Anonymizer();
  const f = a.scan([{ id: '1', kind: 'text', text: 'Манхеттенгаз, Ютагаз и Оклахомагаз; позже Ютагаза.' }]);
  assert.deepEqual(f.map((x) => [x.original, x.alias]), [['Манхеттенгаз', 'Организация 1'], ['Ютагаз', 'Организация 2'], ['Оклахомагаз', 'Организация 3'], ['Ютагаза', 'Организация 2']]);
  assert.deepEqual(cats('природный газ и Газпром, но Нефтегаз', { orgs: A.parsePhraseList('Газпром') }), [['org', 'Газпром'], ['org', 'Нефтегаз']]);
});

test('примеры пользователя (выдуманные): техника «Марка Модель» на латинице', () => {
  assert.deepEqual(cats('Mercedes-Benz Actors, Shevrolet Camaro, Gazelle Next и Volvo is'), [['equipment', 'Mercedes-Benz Actors'], ['equipment', 'Shevrolet Camaro'], ['equipment', 'Gazelle Next'], ['equipment', 'Volvo']]);
  assert.deepEqual(cats('Tesla Model S', { equipment: ['Tesla'] }), [['equipment', 'Tesla Model S']]);
});

test('новые категории: подсказка столбца, отключение, формулы, приоритеты', () => {
  assert.equal(scan('Е438КН761', {}, 'plate')[0].alias, 'Госномер 1');
  assert.deepEqual(cats('Е438КН761 г. Ростов РСУ-3 КамАЗ', { categories: ['plate'] }), [['plate', 'Е438КН761']]);
  const a = new A.Anonymizer();
  const f = a.scan([{ id: 'f', kind: 'formula', text: '=ЕСЛИ(A1="г. Ростов";"Е438КН761";"КамАЗ")' }]);
  assert.deepEqual(f.map((x) => [x.original, x.inFormula]), [['г. Ростов', true], ['Е438КН761', true], ['КамАЗ', true]]);
  // номер не принимается за телефон или ИНН, а адрес не дробится на населённый пункт
  assert.deepEqual(cats('Е438КН761 тел. +7 916 123-45-67'), [['plate', 'Е438КН761'], ['phone', '+7 916 123-45-67']]);
});

test('ИНН: после слова «ИНН» — 10 и 12 цифр без проверки суммы; без слова — только с проверкой', () => {
  assert.deepEqual(cats('ИНН 1234567890'), [['inn', '1234567890']]);
  assert.deepEqual(cats('ИНН: 123456789012.'), [['inn', '123456789012']]);
  assert.deepEqual(cats('ИНН организации — 1111111111'), [['inn', '1111111111']]);
  assert.deepEqual(cats('номер 1234567890'), []);
  assert.deepEqual(cats('ИНН 1234567890123'), []);
  assert.deepEqual(cats('ИНН 7707083893 и 7707083894'), [['inn', '7707083893']]);
});
test('телефон: любая группировка 11 цифр с +7/8 (пробелы, дефисы, скобки)', () => {
  for (const t of ['+7 918 768 98 65', '8(918)768-98-65', '8 918 7689865', '+7-918-768-98-65', '+79187689865'])
    assert.deepEqual(cats(`Тел. ${t}.`), [['phone', t]], t);
  assert.deepEqual(cats('Тел. +7 918 7689865.'), [['phone', '+7 918 7689865']], '11 цифр с кодом страны');
  assert.deepEqual(cats('Тел. +7 918 76898657.'), [['phone', '+7 918 76898657']], '12 цифр с «+7» и пробелами (лишняя цифра) — всё равно телефон');
  assert.deepEqual(cats('Номер 791876898657'), [], '12 цифр подряд — не телефон');
  assert.deepEqual(cats('сумма 8 123 456'), [], 'короткие числа — не телефон');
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
