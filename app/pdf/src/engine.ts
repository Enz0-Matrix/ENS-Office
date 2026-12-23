// SPDX-License-Identifier: AGPL-3.0-or-later
// Обращение к движку из окна: вызовы уходят в поток и возвращаются обещаниями.

import type { Api } from './engine-types';

const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
const waiting = new Map<number, { ok: (v: never) => void; fail: (e: Error) => void }>();
let next = 0;
worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
  const w = waiting.get(e.data.id);
  waiting.delete(e.data.id);
  if (e.data.error !== undefined) w?.fail(new Error(e.data.error));
  else w?.ok(e.data.result as never);
};
worker.onerror = () => {
  for (const w of waiting.values()) w.fail(new Error('движок PDF остановился'));
  waiting.clear();
};

export function call<K extends keyof Api>(method: K, ...args: Parameters<Api[K]>): Promise<ReturnType<Api[K]>> {
  return new Promise((ok, fail) => {
    const id = ++next;
    waiting.set(id, { ok, fail });
    worker.postMessage({ id, method, args });
  });
}
