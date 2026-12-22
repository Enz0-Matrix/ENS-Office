// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: запись модуля в vbaProject.bin книги: «открыть → добавить → сохранить → открыть».
// Запуск: npm run engine; node tests/vba-write.mjs (ENS_OUT=файл.xlsm — оставить результат для olevba)
import { readFileSync, writeFileSync } from 'node:fs';
import init, { Model } from '../src/engine-pkg/engine.js';

await init({ module_or_path: readFileSync(new URL('../src/engine-pkg/engine_bg.wasm', import.meta.url)) });
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };
const load = (bytes) => Model.fromXlsx(bytes, 'b', 'ru', 'Europe/Moscow', 'ru');
const original = readFileSync(new URL('./macros/samples.xlsm', import.meta.url));
const source = 'Sub Заполнить()\n    Range("A1").Value = "записано"\nEnd Sub\n';

const m = load(original);
const before = m.vbaModules();
m.setUserInput(0, 1, 1, 'данные');
m.addVbaModule('Запись1', source);
ok(m.vbaModules().length === before.length + 1, 'модуль добавлен');
const saved = m.toXlsx();
const again = load(saved);
const after = again.vbaModules();
ok(after.length === before.length + 1 && before.every((x, i) => after[i].source === x.source && after[i].name === x.name), 'прежние модули без изменений');
ok(after.at(-1).name === 'Запись1' && after.at(-1).source.includes('Sub Заполнить()'), 'новый модуль читается после сохранения');
ok(again.getFormattedCellValue(0, 1, 1) === 'данные' && again.hasMacros(), 'данные и макросы на месте');
again.addVbaModule('Запись2', source);
ok(load(again.toXlsx()).vbaModules().length === before.length + 2, 'второй проход');
try { again.addVbaModule('Запись2', source); ok(false, 'повтор имени'); } catch (e) { ok(/уже есть/.test(e.message), e.message); }
const plain = new Model('b', 'ru', 'Europe/Moscow', 'ru');
try { plain.addVbaModule('Запись1', source); ok(false, 'книга без проекта'); } catch (e) { ok(/нет проекта VBA/.test(e.message), e.message); }
ok(Buffer.compare(readFileSync(new URL('./macros/samples.xlsm', import.meta.url)), original) === 0, 'исходный файл не изменён');
// Редактор: замена текста модуля переживает сохранение.
const edited = load(original);
const target = edited.vbaModules().find((x) => x.name === 'ErrorHandling');
edited.setVbaModule('ErrorHandling', target.source.replace('Sub Safe', 'Sub Изменено'));
const reloaded = load(edited.toXlsx()).vbaModules();
ok(reloaded.find((x) => x.name === 'ErrorHandling').source.includes('Sub Изменено'), 'текст модуля изменён и читается');
ok(reloaded.length === before.length && reloaded.every((x, i) => x.name === 'ErrorHandling' || x.source === before[i].source), 'остальные модули прежние');
if (process.env.ENS_OUT) writeFileSync(process.env.ENS_OUT, edited.toXlsx());
console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
