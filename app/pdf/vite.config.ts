import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { earlySplash, SHARED_DIR, THEMES_DIR, sharedDeps } from '../shared/vite-shared';
import { pdfLogo } from './src/logo';
import { ocrAssets } from './vite-ocr';

// Общий код интерфейса лежит в ../shared/src (ADR-016). Движок PDFium (WASM) работает в отдельном потоке (ADR-042).
export default defineConfig({
  base: '/',
  plugins: [ocrAssets(fileURLToPath(new URL('.', import.meta.url))), sharedDeps(fileURLToPath(new URL('.', import.meta.url))), earlySplash({ spec: pdfLogo, settingsKey: 'ens-table.settings', skipWebdriver: true })],
  build: { target: 'es2022' },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@embedpdf/pdfium'] },
  server: { fs: { allow: ['.', SHARED_DIR, THEMES_DIR, '../../docs/releases'] } },
  clearScreen: false,
});
