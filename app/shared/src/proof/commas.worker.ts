// SPDX-License-Identifier: AGPL-3.0-or-later
// Фоновый поток запятых: запускает модель из подключённого модуля (ONNX Runtime Web, MIT, лежит в том же модуле).

import { CHUNK, commaFindings, encode, readVocab, tokens } from './commas';
import { unpack } from './module';
import type { Finding } from './rules';

export type CommaRequest = { module: ArrayBuffer; lines: string[] };
export type CommaReply = { found?: Finding[][]; error?: string };

// Только то из ONNX Runtime, что нам нужно: сама библиотека приходит из модуля и в зависимости программ не входит.
interface Tensor { data: Float32Array; dims: number[] }
interface Ort {
  env: { wasm: { wasmBinary?: Uint8Array; numThreads: number } };
  Tensor: new (type: string, data: BigInt64Array, dims: number[]) => unknown;
  InferenceSession: { create(model: Uint8Array): Promise<{ inputNames: string[]; run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>> }> };
}

self.onmessage = async (e: MessageEvent<CommaRequest>) => {
  try {
    const stream = new Blob([e.data.module]).stream().pipeThrough(new DecompressionStream('gzip'));
    const { header, parts } = unpack(new Uint8Array(await new Response(stream).arrayBuffer()));
    const url = URL.createObjectURL(new Blob([parts['ort.mjs'] as BlobPart], { type: 'text/javascript' }));
    const ort = (await import(/* @vite-ignore */ url)) as Ort;
    ort.env.wasm.wasmBinary = parts['ort.wasm'];
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(parts['model.onnx']);
    const vocab = readVocab(new TextDecoder().decode(parts['vocab.txt']));
    const tensor = (v: number[]) => new ort.Tensor('int64', BigInt64Array.from(v, BigInt), [1, v.length]);

    const found: Finding[][] = [];
    for (const line of e.data.lines) {
      const words = tokens(line);
      const probability: number[] = [];
      for (let at = 0; at < words.length; at += CHUNK) {
        const { ids, last } = encode(vocab, words.slice(at, at + CHUNK));
        const feeds: Record<string, unknown> = { input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)) };
        if (session.inputNames.includes('token_type_ids')) feeds.token_type_ids = tensor(ids.map(() => 0));
        const logits = (await session.run(feeds)).logits;
        const n = logits.dims[2];
        for (const pos of last) {
          const row = logits.data.subarray(pos * n, (pos + 1) * n);
          const top = row.reduce((a, b) => Math.max(a, b), -Infinity);
          let all = 0, comma = 0;
          row.forEach((x, i) => { const p = Math.exp(x - top); all += p; if (header.labels.includes(i)) comma += p; });
          probability.push(comma / all);
        }
      }
      // Модель обучена на русском: в строках без русских букв запятые не предлагаем.
      found.push(/[а-яё]/i.test(line) ? commaFindings(line, words, probability) : []);
    }
    self.postMessage({ found } satisfies CommaReply);
  } catch (err) {
    self.postMessage({ error: String(err) } satisfies CommaReply);
  }
};
