// SPDX-License-Identifier: AGPL-3.0-or-later
// Подключение общего кода интерфейса (app/shared/src) к сборке редактора на Vite.
//
// У app/shared нет своих node_modules: зависимости (Tauri, шрифты @fontsource, значки Fluent)
// ставит каждый редактор у себя. Поэтому «голые» импорты из файлов app/shared/src ищем так,
// как если бы их написал сам редактор, — в его node_modules. Относительные импорты не трогаем.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';

/** Каталог общего кода (для `server.fs.allow`). */
export const SHARED_DIR = normalizePath(resolve(dirname(fileURLToPath(import.meta.url)), 'src'));

/** appRoot — каталог редактора (где его package.json и node_modules). */
export function sharedDeps(appRoot: string): Plugin {
  const anchor = normalizePath(resolve(appRoot, 'index.html'));
  return {
    name: 'ens-shared-deps',
    enforce: 'pre',
    async resolveId(id, importer, options) {
      if (!importer || !normalizePath(importer).startsWith(SHARED_DIR + '/')) return null;
      if (id.startsWith('.') || id.startsWith('/') || id.startsWith('\0') || /^[a-z]+:/i.test(id)) return null;
      return this.resolve(id, anchor, { ...options, skipSelf: true });
    },
  };
}
