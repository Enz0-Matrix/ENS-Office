// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Сохранить как»: выбор формата, список того, что формат не сохраняет, имя файла (в браузере). ADR-036.

import type { Node as PMNode } from 'prosemirror-model';
import type { DocMeta } from '../docx';
import { dialog, el } from '../ui';
import { availableFormats, exportLosses, FORMAT_INFO, type ExportFormat } from './index';

export interface SaveChoice { format: ExportFormat; name: string }

/** Спросить формат (и имя, если withName). Esc и «Отмена» дают null. */
export function chooseSaveFormat(doc: PMNode, meta: DocMeta, opts: { name: string; withName: boolean }): Promise<SaveChoice | null> {
  return new Promise((resolve) => {
    dialog((box, close) => {
      let done = false;
      const finish = (v: SaveChoice | null) => { if (done) return; done = true; close(); resolve(v); };
      const fmt = el('select', { ariaLabel: 'Формат файла' }) as HTMLSelectElement;
      for (const f of availableFormats(!!meta.macros)) fmt.add(new Option(FORMAT_INFO[f].label, f));
      const name = el('input', { type: 'text', value: opts.name, ariaLabel: 'Имя файла' }) as HTMLInputElement;
      const ext = el('span', { textContent: '.docx' });
      const hint = el('p', { class: 'hint' });
      const losses = el('div', { class: 'export-losses' });
      const ok = el('button', { class: 'primary', textContent: 'Сохранить' });
      const refresh = () => {
        const f = fmt.value as ExportFormat;
        ext.textContent = f === 'pdf' ? '' : `.${FORMAT_INFO[f].ext}`;
        hint.textContent = FORMAT_INFO[f].hint;
        const l = exportLosses(f, doc, meta);
        losses.replaceChildren();
        if (l.length) {
          losses.append(el('p', { textContent: 'Что этот формат не сохранит:', style: undefined }), el('ul', {}, ...l.map((t) => el('li', { textContent: t }))));
        }
        ok.textContent = f === 'pdf' ? 'Открыть печать' : 'Сохранить';
        (name.parentElement as HTMLElement | null)?.toggleAttribute('hidden', !opts.withName || f === 'pdf');
      };
      fmt.addEventListener('change', refresh);
      ok.addEventListener('click', () => finish({ format: fmt.value as ExportFormat, name: name.value.trim().replace(/[\\/:*?"<>|]/g, '_') || 'Документ' }));
      box.addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(null); });
      box.append(
        el('h2', { textContent: 'Сохранить как' }),
        el('div', { class: 'dlg-row' }, el('label', { textContent: 'Формат' }), fmt),
        el('div', { class: 'dlg-row' }, el('label', { textContent: 'Имя файла' }), name, ext),
        hint, losses,
        el('div', { class: 'dlg-actions' }, el('button', { textContent: 'Отмена', onclick: () => finish(null) }), ok));
      refresh();
    });
  });
}
