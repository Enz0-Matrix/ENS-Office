// SPDX-License-Identifier: AGPL-3.0-or-later
// Словарь пользователя для редакторов без своего окна «Словарь» (у ENS-Text он свой, dict.ts).

import { schedule } from './proof';

const STORE = 'ens.proof.words';
const words = new Set<string>((() => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
})());

export const inUserDict = (w: string): boolean => words.has(w.toLowerCase());

export function addToUserDict(w: string): void {
  words.add(w.toLowerCase());
  try { localStorage.setItem(STORE, JSON.stringify([...words])); } catch { /* без хранилища — до закрытия окна */ }
  schedule(0);
}
