import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { SHARED_DIR, THEMES_DIR, earlySplash, sharedDeps } from '../shared/vite-shared';
import { tableLogo } from './src/logo';

// WebView2 (Windows) и WebKitGTK (Linux) поддерживают ES2022, в том числе await
// на верхнем уровне модуля.
// ENS_SINGLE=1 — версия одним HTML-файлом (scripts/build-single.mjs):
// весь код одним модулем, файлы складываются в dist-single для вкладывания.
const single = process.env.ENS_SINGLE === '1';

export default defineConfig({
  base: single ? './' : '/',
  build: single
    ? {
      target: 'es2022', outDir: 'dist-single', emptyOutDir: true, cssCodeSplit: false, assetsInlineLimit: 0,
      rollupOptions: { output: { inlineDynamicImports: true } },
    }
    : { target: 'es2022' },
  // Общий код интерфейса (лента, команды, шрифты, темы) лежит в ../shared/src (ADR-016).
  plugins: [sharedDeps(fileURLToPath(new URL('.', import.meta.url))), earlySplash({ spec: tableLogo, settingsKey: 'ens-table.settings' })],
  server: { fs: { allow: ['.', SHARED_DIR, THEMES_DIR] } },
  clearScreen: false,
});
