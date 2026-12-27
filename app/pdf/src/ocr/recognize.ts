// SPDX-License-Identifier: AGPL-3.0-or-later
// Распознавание картинки листа: Tesseract (Apache-2.0) в своём потоке, русский и английский. Без интернета.

import type { OcrWord } from '../engine-types';

export interface Recognizer {
  /** Слова с местом в долях картинки. */
  words(image: HTMLCanvasElement): Promise<OcrWord[]>;
  stop(): Promise<void>;
}

export async function startRecognizer(progress: (part: number) => void): Promise<Recognizer> {
  // Библиотека грузится только когда распознавание понадобилось.
  const { createWorker } = (await import('tesseract.js')).default;
  const url = (name: string) => new URL(`/ocr/${name}`, location.origin).href;
  const worker = await createWorker(['rus', 'eng'], 1, {
    workerPath: url('worker.js'), corePath: url('core.wasm.js'), langPath: url('').replace(/\/$/, ''),
    cacheMethod: 'none', workerBlobURL: false,
    logger: (m) => { if (m.status === 'recognizing text') progress(m.progress); },
    errorHandler: () => { /* ошибка придёт отказом самого вызова */ },
  });
  return {
    async words(image) {
      const { data } = await worker.recognize(image, {}, { blocks: true });
      const out: OcrWord[] = [];
      for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
        const height = line.bbox.y1 - line.bbox.y0;
        for (const word of line.words) {
          // Мусор с печатей и пятен распознаётся с низкой уверенностью: в поиске он только мешает.
          if (word.confidence < 30 || !word.text.trim()) continue;
          const { x0, x1 } = word.bbox;
          // Базовая линия — по строке: у слова без выносных букв свой низ выше.
          const b = line.baseline, k = b.x1 === b.x0 ? 0 : (b.y1 - b.y0) / (b.x1 - b.x0);
          const base = b.x1 === b.x0 ? line.bbox.y1 - height * 0.2 : b.y0 + k * (x0 - b.x0);
          out.push({ text: word.text, x: x0 / image.width, y: base / image.height, w: (x1 - x0) / image.width, h: height / image.height });
        }
      }
      return out;
    },
    async stop() { await worker.terminate(); },
  };
}
