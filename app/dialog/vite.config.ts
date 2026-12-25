import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { earlySplash, SHARED_DIR, THEMES_DIR, sharedDeps } from '../shared/vite-shared';
import { dialogLogo } from './src/logo';

// Общий код интерфейса (лента, команды, шрифты, темы) лежит в ../shared/src (ADR-016).
export default defineConfig({
  base: '/',
  // Заставка рисуется из index.html до загрузки скриптов (earlySplash), в автотестах её нет (кроме ?splash=1).
  plugins: [sharedDeps(fileURLToPath(new URL('.', import.meta.url))), earlySplash({ spec: dialogLogo, settingsKey: 'ens-dialog.settings', skipWebdriver: true })],
  build: { target: 'es2022' },
  server: { fs: { allow: ['.', SHARED_DIR, THEMES_DIR] } },
  clearScreen: false,
});
