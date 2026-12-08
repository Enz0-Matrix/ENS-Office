// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Вернуть исходные данные» (ADR-032): обратное обезличивание. Читает файл соответствия «….ensmap.xlsx», находит в открытой
// книге псевдонимы («Лицо 1»), показывает список замен с выбором и записывает результат в НОВЫЙ файл «… (восстановлено).xlsx».
// Открытая (обезличенная) книга и её файл не меняются. Движок (чтение файла, поиск, замены) — `app/shared/src/anonymize/restore.ts`.

import type { Model } from './engine';
import { buildAnonymized, collectItems, restoredFileName, type AnonFinding } from './anonymize-book';
import { planRestore, readEnsmap, type RestoreFinding, type RestorePlan } from '../../shared/src/anonymize';

export interface RestoreHost {
  model(): Model;
  /** Имя документа без расширения. */
  title(): string;
  /** Выбрать файл соответствия. По умолчанию окно выбора файла браузера. */
  pickFile?(): Promise<{ name: string; bytes: Uint8Array } | null>;
  /** Записать файлы (на десктопе рядом с исходным, в браузере скачать). Ответ: куда записано; `null` — отмена. */
  save(files: { name: string; bytes: Uint8Array }[]): Promise<string[] | null>;
  toast(text: string): void;
  focus(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function pickEnsmapFile(): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx';
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Открыть окно «Вернуть исходные данные». */
export function openRestore(host: RestoreHost): void {
  const overlay = document.getElementById('recovery')!;
  const close = () => { overlay.hidden = true; host.focus(); };
  const m = host.model();
  overlay.innerHTML = `<div class="modal"><h2>Вернуть исходные данные</h2>
    <p>Откройте <b>файл соответствия</b> «… .ensmap.xlsx», который программа сохранила при обезличивании этой книги. Она найдёт в открытой книге
    псевдонимы («Лицо 1», «Телефон 2») и покажет, чем их заменить. Результат записывается в <b>новый файл</b> «… (восстановлено).xlsx»;
    открытая книга и её файл не меняются.</p>
    <p style="font-size:12px;opacity:.85">Файл соответствия содержит оригиналы: храните его отдельно от обезличенного документа. Если файл потерян, вернуть данные нельзя.</p>
    <div class="rec-actions"><button data-act="cancel">Отмена</button><button data-act="pick" class="primary">Выбрать файл соответствия…</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  box.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'cancel') close();
    if (act === 'pick') void pick();
  });

  const fail = (text: string) => {
    box.innerHTML = `<h2>Вернуть исходные данные</h2><p>${esc(text)}</p><div class="rec-actions"><button data-act="cancel">Закрыть</button><button data-act="again" class="primary">Выбрать другой файл…</button></div>`;
    box.onclick = (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'cancel') close();
      if (act === 'again') void pick();
    };
  };

  async function pick(): Promise<void> {
    const file = await (host.pickFile ?? pickEnsmapFile)();
    if (!file) return;
    box.innerHTML = '<h2>Вернуть исходные данные</h2><p>Читаю файл соответствия и книгу…</p>';
    await new Promise((r) => setTimeout(r, 0));
    try {
      const map = await readEnsmap(file.bytes);
      if (!map.rows.length) { fail('В файле соответствия нет ни одной замены.'); return; }
      const items = collectItems(m, { mode: { by: 'values' }, extras: true, headerRows: 0 });
      const plan = planRestore(items.map((i) => ({ id: i.id, text: i.text, inFormula: i.inFormula })), map.rows, { document: `${host.title()}.xlsx` });
      review(file.name, items, plan, map.rows.length);
    } catch (err) {
      fail(`Не удалось прочитать файл соответствия: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function review(fileName: string, items: ReturnType<typeof collectItems>, plan: RestorePlan, aliases: number): void {
    const where = new Map(items.map((i) => [i.id, i.where]));
    const chosen = new Set(plan.findings.filter((f) => !f.declined).map((f) => f.key));
    const exact = plan.findings.filter((f) => !f.declined);
    const declined = plan.findings.filter((f) => f.declined);
    const foreign = plan.findings.filter((f) => f.foreign).length;
    const groups = new Map<string, RestoreFinding[]>();
    for (const f of exact) (groups.get(f.label) ?? groups.set(f.label, []).get(f.label)!).push(f);
    const PAGE = 200;
    const shown = new Map<string, number>([...groups.keys()].map((k) => [k, PAGE]));
    const row = (f: RestoreFinding) => `<div style="display:flex;gap:6px;align-items:baseline;margin:1px 0 1px 18px;font-size:13px"><label style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><input type="checkbox" data-key="${esc(f.key)}"${chosen.has(f.key) ? ' checked' : ''}> ${esc(f.found)} → <b>${esc(f.original)}</b>${f.caseChanged ? ' <i>(регистр изменён)</i>' : ''}${f.inFormula ? ' <i>(в формуле)</i>' : ''}</label><span style="font-size:11px;opacity:.65;white-space:nowrap">${esc(where.get(f.itemId) ?? '')}</span></div>`;
    const draw = () => {
      box.innerHTML = `<h2>Найдено псевдонимов: ${plan.findings.length.toLocaleString('ru-RU')}</h2>
        <p style="font-size:13px">Файл соответствия «${esc(fileName)}»: ${aliases.toLocaleString('ru-RU')} замен.${foreign ? ` <b>У ${foreign} псевдонимов в файле указан другой документ</b>: проверьте, что это файл соответствия именно для этой книги.` : ''}${plan.unusedAliases > 0 ? ` В книге не встретилось: ${plan.unusedAliases.toLocaleString('ru-RU')}.` : ''}</p>
        ${plan.findings.length ? '' : '<p>В открытой книге нет псевдонимов из этого файла соответствия.</p>'}
        <div style="max-height:42vh;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:4px 8px">
        ${[...groups.entries()].map(([label, list]) => {
          const on = list.filter((f) => chosen.has(f.key)).length;
          const n = shown.get(label)!;
          return `<details open><summary style="cursor:pointer;font-weight:600;margin:4px 0"><label><input type="checkbox" data-group="${esc(label)}"${on === list.length ? ' checked' : ''}> ${esc(label)}</label> <span style="font-weight:400;opacity:.7">${on} из ${list.length}</span></summary>
            ${list.slice(0, n).map(row).join('')}${list.length > n ? `<button data-more="${esc(label)}" style="margin-left:18px">Показать ещё (${list.length - n})</button>` : ''}</details>`;
        }).join('')}
        ${declined.length ? `<details><summary style="cursor:pointer;font-weight:600;margin:4px 0">Изменённые формы (${declined.length}): по умолчанию не заменяются</summary><div style="font-size:12px;opacity:.8;margin:2px 0 4px 18px">Падеж оригинала программа не меняет: вернёт именительный («Петров Пётр» вместо «Петрову Петру»), поправьте руками.</div>${declined.map(row).join('')}</details>` : ''}
        ${plan.unknown.length ? `<details><summary style="cursor:pointer;font-weight:600;margin:4px 0">Нет в файле соответствия (${plan.unknown.length})</summary><div style="font-size:12px;opacity:.8;margin:2px 0 4px 18px">Похоже на псевдонимы, но такого номера в файле нет: новый текст с тем же шаблоном или другой файл соответствия. Не заменяются.</div>${plan.unknown.slice(0, 50).map((u) => `<div style="margin-left:18px;font-size:13px">${esc(u.text)} <span style="font-size:11px;opacity:.65">${esc(where.get(u.itemId) ?? '')}</span></div>`).join('')}${plan.unknown.length > 50 ? `<div style="margin-left:18px;opacity:.7">… и ещё ${plan.unknown.length - 50}</div>` : ''}</details>` : ''}
        ${plan.ambiguous.length ? `<p style="font-size:12px;margin:6px 0">Не заменяются: у псевдонимов ${plan.ambiguous.map(esc).join(', ')} в файле несколько разных оригиналов.</p>` : ''}
        </div>
        <div class="rec-actions"><button data-act="back">Назад</button><button data-act="cancel">Отмена</button><button data-act="save" class="primary"${chosen.size ? '' : ' disabled'}>Создать копию…</button></div>`;
      box.querySelectorAll<HTMLInputElement>('[data-group]').forEach((cb) => {
        const list = groups.get(cb.dataset.group!) ?? [];
        const on = list.filter((f) => chosen.has(f.key)).length;
        cb.indeterminate = on > 0 && on < list.length;
      });
    };
    draw();
    box.onclick = null;
    const keepScroll = () => { const y = box.querySelector('div[style*="overflow:auto"]')?.scrollTop ?? 0; draw(); const list = box.querySelector('div[style*="overflow:auto"]'); if (list) list.scrollTop = y; };
    box.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.key !== undefined) { if (t.checked) chosen.add(t.dataset.key); else chosen.delete(t.dataset.key); }
      else if (t.dataset.group !== undefined) for (const f of groups.get(t.dataset.group) ?? []) { if (t.checked) chosen.add(f.key); else chosen.delete(f.key); }
      else return;
      keepScroll();
    });
    box.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      const more = el.closest<HTMLElement>('[data-more]')?.dataset.more;
      if (more !== undefined) { shown.set(more, shown.get(more)! + PAGE); keepScroll(); return; }
      const act = el.closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'cancel') close();
      if (act === 'back') openRestore(host);
      if (act === 'save') void save(items, plan, chosen);
    });
  }

  async function save(items: ReturnType<typeof collectItems>, plan: RestorePlan, chosen: Set<string>): Promise<void> {
    try {
      const findings: AnonFinding[] = plan.findings.map((f) => ({ key: f.key, itemId: f.itemId, category: 'restore', label: f.label, start: f.start, end: f.end, original: f.found, alias: f.original }));
      const res = buildAnonymized(m, items, findings, chosen, { keepMeta: true });
      const name = restoredFileName(`${host.title()}.xlsx`);
      const where = await host.save([{ name, bytes: res.xlsx }]);
      if (!where) return;
      box.innerHTML = `<h2>Готово</h2><p>Возвращено: ${res.stats.replaced.toLocaleString('ru-RU')}${res.stats.sheetsRenamed ? `, переименовано листов: ${res.stats.sheetsRenamed}` : ''}.</p>
        <p>Записано:<br>${where.map((w) => `<code>${esc(w)}</code>`).join('<br>')}</p>
        <p><b>В новом файле снова персональные данные.</b> Не отправляйте его туда, куда нельзя отдавать оригиналы.</p>
        <ul style="font-size:13px;margin:6px 0 6px 18px;padding:0">
          <li>Открытая книга не менялась.</li>
          <li>Значения, вернувшиеся из чисел (например, ИНН), записаны текстом.</li>
          <li>Журнал изменений и рисунки не восстанавливаются.</li>
          ${res.warnings.filter((w) => !/Автопоиск/.test(w)).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
        <div class="rec-actions"><button data-act="close" class="primary">Закрыть</button></div>`;
      box.querySelector('[data-act="close"]')!.addEventListener('click', close);
    } catch (err) {
      host.toast(`Не удалось создать копию: ${String(err)}`);
    }
  }
}
