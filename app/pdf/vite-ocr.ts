// SPDX-License-Identifier: AGPL-3.0-or-later
// Файлы распознавания (поток Tesseract, WASM и модели языков) берутся из node_modules и кладутся в `ocr/` под
// постоянными именами: программа работает без интернета, а двоичных файлов в репозитории нет.

import { createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const FILES: Record<string, string> = {
  'ocr/worker.js': 'tesseract.js/dist/worker.min.js',
  'ocr/core.wasm.js': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'ocr/rus.traineddata.gz': '@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz',
  'ocr/eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};

export function ocrAssets(appRoot: string): Plugin {
  const path = (name: string): string => join(appRoot, 'node_modules', FILES[name]);
  return {
    name: 'ens-pdf-ocr',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').split('?')[0].slice(1);
        if (!Object.hasOwn(FILES, name)) { next(); return; }
        res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        createReadStream(path(name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of Object.keys(FILES)) this.emitFile({ type: 'asset', fileName: name, source: readFileSync(path(name)) });
    },
  };
}
