// SPDX-License-Identifier: AGPL-3.0-or-later
// Собирает офлайн-страницу tools/docx-scrub.html из core.mjs и page.template.html (ядро вставляется внутрь страницы).
// Запуск: node tools/docx-scrub/build.mjs        — записать страницу
//         node tools/docx-scrub/build.mjs --check — проверить, что записанная страница свежая
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export function buildPage() {
  const core = readFileSync(join(here, 'core.mjs'), 'utf8').replace(/^export (async function|function|const)/gm, '$1');
  if (/^export /m.test(core)) throw new Error('В core.mjs остался export, который страница не поймёт');
  const tpl = readFileSync(join(here, 'page.template.html'), 'utf8');
  return tpl.replace('/*CORE*/', () => core.replace(/<\/script/gi, '<\\/script'));
}
const target = join(here, '..', 'docx-scrub.html');
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = buildPage();
  if (process.argv.includes('--check')) {
    const cur = readFileSync(target, 'utf8');
    if (cur !== html) { console.error('tools/docx-scrub.html устарел: запустите node tools/docx-scrub/build.mjs'); process.exit(1); }
    console.log('tools/docx-scrub.html свежий');
  } else {
    writeFileSync(target, html);
    console.log(`Записано: ${target}`);
  }
}
