// SPDX-License-Identifier: AGPL-3.0-or-later
// Прямой confirm() запрещён во всех приложениях: в оболочке Tauri он возвращает обещание, и вопрос «проходит»
// без ответа пользователя. Вместо него `await ask(…)` из app/shared/src/platform.ts. Запуск: node tests/no-confirm.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const bad = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { walk(path); continue; }
    if (!name.endsWith('.ts')) continue;
    readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$|^\s*\*.*$|\/\*.*?\*\/|`[^`]*confirm[^`]*`/g, '');
      // Разрешён только вызов внутри самого `ask`.
      if (/(^|[^\w.]|window\.)confirm\s*\(/.test(code) && !(path.endsWith(join('shared', 'src', 'platform.ts')) && code.includes('await (window.confirm(message)'))) bad.push(`${relative(root, path)}:${i + 1}: ${line.trim()}`);
    });
  }
};
for (const app of readdirSync(root)) {
  const src = join(root, app, 'src');
  try { walk(src); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
console.log(bad.length ? `FAIL прямой confirm():\n${bad.join('\n')}` : 'OK   прямых confirm() нет');
process.exit(bad.length ? 1 : 0);
