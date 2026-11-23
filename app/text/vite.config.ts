import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { sharedDeps } from '../shared/vite-shared';

// Общий код интерфейса (лента, команды, шрифты, темы) лежит в ../shared/src (ADR-016).
export default defineConfig({
  base: '/',
  plugins: [sharedDeps(fileURLToPath(new URL('.', import.meta.url)))],
  build: { target: 'es2022' },
  server: { fs: { allow: ['..'] } },
  clearScreen: false,
});
