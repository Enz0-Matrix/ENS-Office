// SPDX-License-Identifier: AGPL-3.0-or-later
// Орфография: настоящие spell.wasm и словари под Node. Запуск: node app/shared/tests/proof.test.cjs
const assert = require('node:assert');
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const dir = join(__dirname, '..', 'src', 'proof');
(async () => {
  // Node 22.18+ понимает TypeScript без сборки.
  const { createEngine, isCorrect } = await import(pathToFileURL(join(dir, 'engine.ts')));
  const { words } = await import(pathToFileURL(join(dir, 'words.ts')));
  const make = await createEngine(readFileSync(join(dir, 'spell.wasm')));
  const dict = (l) => make(gunzipSync(readFileSync(join(dir, 'dict', `${l}.aff.gz.bin`))), gunzipSync(readFileSync(join(dir, 'dict', `${l}.dic.gz.bin`))));
  const ru = dict('ru');
  const en = dict('en');

  const text = 'Инжинер отправил отчёт, расчет и график на mail@example.ru; РСУ-3, ООО, 1С, северо-запад — по-русски, идёт и идет.';
  assert.deepStrictEqual(words(text).filter((w) => !isCorrect(ru, w.text)).map((w) => w.text), ['Инжинер']);
  assert.ok(ru.suggest('инжинер').includes('инженер'));
  assert.ok(isCorrect(en, 'received') && !isCorrect(en, 'recieved'));
  assert.ok(en.suggest('recieved').includes('received'));

  const soft = words('пере\u00ADнос ’ don’t www.site.com C:\\Папка\\файл.docx');
  assert.deepStrictEqual(soft.map((w) => w.text), ['перенос', "don't"]);
  assert.strictEqual(soft[0].to - soft[0].from, 'пере\u00ADнос'.length);
  console.log('✓ орфография: движок, словари, разбивка на слова');
})().catch((e) => { console.error(e); process.exit(1); });

// Проверка по кнопке: свои правила, разбивка для модели, формат модуля.
(async () => {
  const { ruleFindings } = await import(pathToFileURL(join(dir, 'rules.ts')));
  const fixed = (s) => ruleFindings(s).sort((a, b) => b.from - a.from).reduce((t, f) => t.slice(0, f.from) + f.fix + t.slice(f.to), s);
  for (const [bad, good] of [
    ['Договор должен подписыватся сторонами.', 'Договор должен подписываться сторонами.'],
    ['Отпуск согласно приказа перенесён.', 'Отпуск согласно приказу перенесён.'],
    ['По окончанию работ составляется акт.', 'По окончании работ составляется акт.'],
    ['В виду отсутствия кворума.', 'Ввиду отсутствия кворума.'],
    ['Счёт счёт оплачен ,но акт,не подписан .', 'Счёт оплачен, но акт, не подписан.'],
  ]) assert.strictEqual(fixed(bad), good);
  for (const ok of [
    'Он должен, как мне нравится, подписаться.', 'Ему нравится, будет учиться.', 'Согласно приказу № 5, 1,5 т и 2 : 1.', 'Это было очень очень давно.',
    'Иметь в виду отсутствие замечаний', 'Файлы .docx и сайт ens.ru, версия 2.0.2 ... готова!', 'Приказ по прибытию груза',
  ]) assert.deepStrictEqual(ruleFindings(ok), [], ok);
  console.log('✓ проверка по кнопке: правила');
})().catch((e) => { console.error(e); process.exit(1); });
