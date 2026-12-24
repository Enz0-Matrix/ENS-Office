// SPDX-License-Identifier: AGPL-3.0-or-later
// Тесты общего кода без браузера: движок обезличивания, ограничение ожидания (timeout.ts), орфография. Запуск: node app/shared/tests/run.mjs
// TypeScript собирается в CommonJS во временную папку (tsc берётся из app/text/node_modules или app/table/node_modules).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..', '..');
const tsc = ['text', 'table', 'slides'].map((a) => join(app, a, 'node_modules/typescript/bin/tsc')).find(existsSync);
if (!tsc) {
  console.error('Не найден tsc: выполните npm ci в app/text.');
  process.exit(2);
}
const out = mkdtempSync(join(tmpdir(), 'ens-shared-'));
try {
  execFileSync(
    process.execPath,
    [tsc, '--ignoreConfig', '--strict', '--target', 'ES2022', '--module', 'commonjs', '--lib', 'ES2022,DOM', '--outDir', out, join(app, 'shared/src/anonymize/index.ts')],
    { stdio: 'inherit' },
  );
  // Отдельная папка: у каждого собранного модуля свой корень, пути друг друга не сдвигаются.
  const outTimeout = join(out, 'timeout');
  execFileSync(
    process.execPath,
    [tsc, '--ignoreConfig', '--strict', '--target', 'ES2022', '--module', 'commonjs', '--lib', 'ES2022,DOM', '--outDir', outTimeout, join(app, 'shared/src/timeout.ts')],
    { stdio: 'inherit' },
  );
  const r = spawnSync(process.execPath, ['--test', join(here, 'anonymize.test.cjs'), join(here, 'timeout.test.cjs')], { stdio: 'inherit', env: { ...process.env, ENS_ANON_DIST: out, ENS_TIMEOUT_DIST: outTimeout } });
  const p = spawnSync(process.execPath, [join(here, 'proof.test.cjs')], { stdio: 'inherit' });
  process.exitCode = r.status || p.status || 0;
} finally {
  rmSync(out, { recursive: true, force: true });
}
