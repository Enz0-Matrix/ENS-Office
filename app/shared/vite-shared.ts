// SPDX-License-Identifier: AGPL-3.0-or-later
// Подключение общего кода интерфейса (app/shared/src) к сборке редактора на Vite.
//
// У app/shared нет своих node_modules: зависимости (Tauri, шрифты @fontsource, значки Fluent)
// ставит каждый редактор у себя. Поэтому «голые» импорты из файлов app/shared/src ищем так,
// как если бы их написал сам редактор, — в его node_modules. Относительные импорты не трогаем.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';
import { BASE_CSS, logoHtml, slug, type LogoSpec } from './src/splash-core';

/** Каталог общего кода: `src` и файлы тем `themes` (для `server.fs.allow`). */
export const SHARED_DIR = normalizePath(resolve(dirname(fileURLToPath(import.meta.url))));
/** Файлы тем в корне репозитория (сезонные вшиваются в программу). */
export const THEMES_DIR = normalizePath(resolve(SHARED_DIR, '../../themes'));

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

/**
 * Ранняя заставка: логотип редактора в index.html, показывается сразу при разборе страницы, до загрузки скриптов
 * (раньше она появлялась после пустого окна). Дальше `showStartupSplash` берёт этот элемент (`#ens-early`) и оживляет.
 * Маленький встроенный скрипт убирает её, если заставка отключена в настройках (`startupSplash: false`) или идёт автотест
 * (`navigator.webdriver`; для проверки заставки `?splash=1`), а запасной таймер убирает, если скрипты не загрузились.
 */
export function earlySplash(opts: { spec: LogoSpec; settingsKey: string; skipWebdriver?: boolean }): Plugin {
  const { spec, settingsKey } = opts;
  const css = `${BASE_CSS}\n${spec.css}\n${spec.softCss ?? ''}`;
  const markup = `<div id="ens-early" class="ens-splash on" data-motion="none">${logoHtml(spec, { size: 112, side: 'height', motion: 'none', phase: 'start' })}</div>`;
  const script = `(function(){var e=document.getElementById('ens-early');if(!e)return;try{var s=JSON.parse(localStorage.getItem(${JSON.stringify(settingsKey)})||'{}');`
    + `if(s.startupSplash===false${opts.skipWebdriver ? "||(navigator.webdriver&&location.search.indexOf('splash=1')<0)" : ''}){e.remove();return}}catch(x){}`
    + `setTimeout(function(){var n=document.getElementById('ens-early');if(n)n.remove()},20000)})();`;
  return {
    name: 'ens-early-splash',
    transformIndexHtml: {
      order: 'pre',
      handler: (html: string) => html
        .replace('</head>', () => `<style id="ens-early-css-${slug(spec.name)}">${css}</style></head>`)
        .replace(/<body[^>]*>/, (m) => `${m}${markup}<script>${script}</script>`),
    },
  };
}
