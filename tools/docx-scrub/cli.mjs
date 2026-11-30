// SPDX-License-Identifier: AGPL-3.0-or-later
// Запуск: node tools/docx-scrub/cli.mjs вход.docx [выход.docx]
import { readFileSync, writeFileSync } from 'node:fs';
import { scrubDocx, previewText } from './core.mjs';

const [src, dst] = process.argv.slice(2);
if (!src) {
  console.error('Использование: node tools/docx-scrub/cli.mjs вход.docx [выход.docx]');
  process.exit(2);
}
const out = dst ?? src.replace(/\.docx$/i, '') + ' (обезличен).docx';
if (out === src) {
  console.error('Выходной файл должен отличаться от входного: исходник не перезаписываем.');
  process.exit(2);
}
const { bytes, report } = await scrubDocx(new Uint8Array(readFileSync(src)));
writeFileSync(out, bytes);
console.log(`Готово: ${out}`);
console.log(`Текстовых фрагментов обезличено: ${report.textRuns}; атрибутов: ${report.attrs}; внешних ссылок заменено: ${report.rels}; рисунков заменено: ${report.images}.`);
for (const r of report.removed) console.log(`  очищено: ${r}`);
for (const w of report.warnings) console.log(`  ВНИМАНИЕ: ${w}`);
console.log(`Начало текста результата: «${await previewText(bytes, 160)}»`);
console.log('Просмотрите результат глазами до публикации: полное обезличивание не гарантируется.');
