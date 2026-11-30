// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Обезличить документ» (ADR-021, этап 3): режим, список находок с выбором, запись копии и файла соответствия.
// Поиск персональных данных делает общий движок правил (`app/shared/src/anonymize`), запись в книгу — `anonymize-book.ts`.
// Исходная книга и файл не меняются: результат — всегда новый файл «… (обезличено).xlsx».

import { isExternalSheet, type Model } from './engine';
import {
  buildAnonymized, collectItems, type AnonEngine, type AnonFinding, type AnonItem, type ColumnRule,
} from './anonymize-book';

/** Движок правил с необязательными расширениями (`Anonymizer` из общего кода). */
export interface AnonEngineFull extends AnonEngine {
  /** Пакетами, с передачей управления между ними: интерфейс не замирает на больших книгах. */
  scanAsync?(items: Parameters<AnonEngine['scan']>[0], rules?: unknown, opts?: { chunk: number }): Promise<AnonFinding[]>;
  /** Принять находку: занести в таблицу соответствия и вернуть окончательный псевдоним (в порядке поиска). */
  commit(finding: AnonFinding, document?: string): string;
  /** Содержимое файла «….ensmap.xlsx». */
  toEnsmap(info?: { date?: string; program?: string }): Uint8Array;
}

export interface AnonHost {
  model(): Model;
  /** Имя документа без расширения. */
  title(): string;
  engine(): Promise<AnonEngineFull>;
  /** Записать файлы (на десктопе — рядом с исходным; в браузере — скачать). Ответ: куда записано; `null` — отмена. */
  save(files: { name: string; bytes: Uint8Array }[]): Promise<string[] | null>;
  toast(text: string): void;
  focus(): void;
}

const HINTS: [string, string][] = [
  ['fio', 'ФИО'], ['phone', 'Телефон'], ['email', 'Email'], ['inn', 'ИНН'], ['passport', 'Паспорт'],
  ['snils', 'СНИЛС'], ['card', 'Номер карты'], ['address', 'Адрес'],
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const colName = (c: number) => { let s = ''; for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const WARNING = 'Автопоиск не гарантирует полноты, особенно для ФИО в свободном тексте. Проверьте результат глазами, прежде чем отдавать файл: программа не называет его «безопасным для публикации».';

/** Столбцы с данными по листам — для режима «по столбцам». */
function columnsOf(m: Model): { sheet: number; sheetName: string; column: number; title: string }[] {
  const out: { sheet: number; sheetName: string; column: number; title: string }[] = [];
  m.getWorksheetsProperties().forEach((p, sheet) => {
    if (isExternalSheet(p.name)) return;
    const lastCol = Math.min(200, Math.max(1, m.getSheetDimension(sheet)[3]));
    for (let c = 1; c <= lastCol; c++) {
      if (!m.getRowsWithData(sheet, c).length) continue;
      const head = m.getFormattedCellValue(sheet, 1, c).trim();
      out.push({ sheet, sheetName: p.name, column: c, title: head ? `${colName(c)}: ${head.slice(0, 40)}` : colName(c) });
    }
  });
  return out;
}

/** Открыть окно обезличивания. */
export function openAnonymize(host: AnonHost): void {
  const overlay = document.getElementById('recovery')!;
  const close = () => { overlay.hidden = true; host.focus(); };
  const m = host.model();
  const cols = columnsOf(m);
  // Один движок на окно: нумерация псевдонимов и таблица соответствия сквозные между поиском и записью.
  let enginePromise: Promise<AnonEngineFull> | null = null;
  const getEngine = () => (enginePromise ??= host.engine());
  overlay.innerHTML = `<div class="modal"><h2>Обезличить документ</h2>
    <p>Программа найдёт ФИО, телефоны, email, паспорта, СНИЛС, ИНН, номера карт и адреса, заменит их псевдонимами («Лицо 1», «Телефон 2») и сохранит
    <b>новый файл</b> «… (обезличено).xlsx». Исходная книга и файл не меняются. Таблица соответствия — отдельным файлом «… .ensmap.xlsx»: <b>в нём
    остаются оригиналы, храните его отдельно от обезличенного документа</b>.</p>
    <p><label><input type="radio" name="mode" value="values" checked> По значениям: просмотреть всё содержимое книги</label><br>
    <label><input type="radio" name="mode" value="columns"> По столбцам: заменить значения в выбранных столбцах целиком</label></p>
    <p data-f="headrow" hidden><label><input type="checkbox" data-f="header" checked> Первая строка — заголовки столбцов, их не менять</label></p>
    <div data-f="cols" hidden style="max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:6px 8px;margin-bottom:8px">
      ${cols.map((c, i) => `<div style="display:flex;gap:8px;align-items:center;margin:2px 0"><label style="flex:1"><input type="checkbox" data-col="${i}"> ${esc(c.sheetName)} · ${esc(c.title)}</label>
        <select data-hint="${i}">${HINTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>`).join('') || '<i>В книге нет данных.</i>'}
    </div>
    <p><label><input type="checkbox" data-f="extras" checked> Имена листов, примечания и их авторы, подписи фигур и диаграмм, свойства файла (автор, «кем изменён»), журнал изменений</label></p>
    <p style="font-size:12px;opacity:.85">${esc(WARNING)}</p>
    <div class="rec-actions"><button data-act="cancel">Отмена</button><button data-act="scan" class="primary">Найти</button></div></div>`;
  overlay.hidden = false;
  const box = overlay.querySelector<HTMLElement>('.modal')!;
  const $f = (n: string) => box.querySelector<HTMLElement>(`[data-f="${n}"]`)!;
  box.querySelectorAll<HTMLInputElement>('[name="mode"]').forEach((r) => r.addEventListener('change', () => {
    const columns = box.querySelector<HTMLInputElement>('[name="mode"]:checked')!.value === 'columns';
    $f('cols').hidden = !columns; $f('headrow').hidden = !columns;
  }));
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  box.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'cancel') close();
    if (act === 'scan') {
      const byColumns = box.querySelector<HTMLInputElement>('[name="mode"]:checked')!.value === 'columns';
      const rules: ColumnRule[] = byColumns
        ? cols.flatMap((c, i) => box.querySelector<HTMLInputElement>(`[data-col="${i}"]`)!.checked ? [{ sheet: c.sheet, column: c.column, hint: box.querySelector<HTMLSelectElement>(`[data-hint="${i}"]`)!.value }] : [])
        : [];
      if (byColumns && !rules.length) { host.toast('Отметьте хотя бы один столбец.'); return; }
      void scan(byColumns ? { by: 'columns', rules } : { by: 'values' }, box.querySelector<HTMLInputElement>('[data-f="extras"]')!.checked, box.querySelector<HTMLInputElement>('[data-f="header"]')!.checked ? 1 : 0);
    }
  });

  async function scan(mode: Parameters<typeof collectItems>[1]['mode'], extras: boolean, headerRows: number): Promise<void> {
    box.innerHTML = '<h2>Обезличить документ</h2><p data-f="progress">Читаю книгу…</p><div class="rec-actions"><button data-act="cancel">Отмена</button></div>';
    box.onclick = null;
    let cancelled = false;
    box.querySelector('[data-act="cancel"]')!.addEventListener('click', () => { cancelled = true; close(); });
    const progress = (t: string) => { const p = box.querySelector('[data-f="progress"]'); if (p) p.textContent = t; };
    try {
      await new Promise((r) => setTimeout(r, 0)); // дать окну отрисоваться
      const items = collectItems(m, { mode, extras, headerRows });
      progress(`Просматриваю ${items.length.toLocaleString('ru-RU')} строк…`);
      await new Promise((r) => setTimeout(r, 0));
      const engine = await getEngine();
      const payload = items.map((i) => ({ id: i.id, kind: i.kind, text: i.text, hint: i.hint, inFormula: i.inFormula }));
      const findings = engine.scanAsync ? await engine.scanAsync(payload, undefined, { chunk: 2000 }) : engine.scan(payload);
      if (cancelled) return;
      const chosen = new Set(findings.filter((f) => !f.inFormula).map((f) => f.key));
      review(items, findings, chosen);
    } catch (err) {
      if (cancelled) return;
      box.innerHTML = `<h2>Обезличить документ</h2><p>Не удалось выполнить поиск: ${esc(String(err))}</p><div class="rec-actions"><button data-act="close" class="primary">Закрыть</button></div>`;
      box.querySelector('[data-act="close"]')!.addEventListener('click', close);
    }
  }

  function review(items: AnonItem[], findings: AnonFinding[], chosen: Set<string>): void {
    const itemOf = new Map(items.map((i) => [i.id, i]));
    const groups = new Map<string, AnonFinding[]>();
    for (const f of findings) (groups.get(f.label) ?? groups.set(f.label, []).get(f.label)!).push(f);
    const inFormula = findings.filter((f) => f.inFormula).length;
    const PAGE = 200;
    const shown = new Map<string, number>([...groups.keys()].map((k) => [k, PAGE]));
    const draw = () => {
      box.innerHTML = `<h2>Найдено: ${findings.length.toLocaleString('ru-RU')}</h2>
        <p>${findings.length ? `Отмеченные замены войдут в копию. Снимите отметку с того, что менять не нужно${inFormula ? `; находки внутри формул (${inFormula}) по умолчанию не отмечены, потому что заменяется текст в самой формуле. Если то же значение заменено в ячейках, а в формуле оставлено, формула перестанет его находить (например, сравнение с именем даст ложь): отметьте и их` : ''}.` : 'Ничего не найдено. Автопоиск неполон: это не значит, что персональных данных в книге нет.'}</p>
        <div style="max-height:46vh;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:4px 8px">
        ${[...groups.entries()].map(([label, list]) => {
          const on = list.filter((f) => chosen.has(f.key)).length;
          const n = shown.get(label)!;
          return `<details open><summary style="cursor:pointer;font-weight:600;margin:4px 0"><label><input type="checkbox" data-group="${esc(label)}"${on === list.length ? ' checked' : ''}> ${esc(label)}</label> <span style="font-weight:400;opacity:.7">${on} из ${list.length}</span></summary>
            ${list.slice(0, n).map((f) => `<div style="display:flex;gap:6px;align-items:baseline;margin:1px 0 1px 18px;font-size:13px"><label style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><input type="checkbox" data-key="${esc(f.key)}"${chosen.has(f.key) ? ' checked' : ''}> ${esc(f.original)} → <b>${esc(f.alias)}</b></label><span style="font-size:11px;opacity:.65;white-space:nowrap">${esc(itemOf.get(f.itemId)?.where ?? '')}</span></div>`).join('')}
            ${list.length > n ? `<button data-more="${esc(label)}" style="margin-left:18px">Показать ещё (${list.length - n})</button>` : ''}</details>`;
        }).join('')}</div>
        <p style="font-size:12px;opacity:.85">${esc(WARNING)}</p>
        <div class="rec-actions"><button data-act="back">Назад</button><button data-act="cancel">Отмена</button><button data-act="save" class="primary"${chosen.size ? '' : ' disabled'}>Создать копию…</button></div>`;
      // Группа, выбранная частично, — «неопределённое» состояние флажка.
      box.querySelectorAll<HTMLInputElement>('[data-group]').forEach((cb) => {
        const list = groups.get(cb.dataset.group!) ?? [];
        const on = list.filter((f) => chosen.has(f.key)).length;
        cb.indeterminate = on > 0 && on < list.length;
      });
    };
    draw();
    box.onclick = null;
    box.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.key !== undefined) { if (t.checked) chosen.add(t.dataset.key); else chosen.delete(t.dataset.key); }
      else if (t.dataset.group !== undefined) for (const f of groups.get(t.dataset.group) ?? []) { if (t.checked) chosen.add(f.key); else chosen.delete(f.key); }
      else return;
      const y = box.querySelector('div[style*="overflow:auto"]')?.scrollTop ?? 0;
      draw();
      const list = box.querySelector('div[style*="overflow:auto"]'); if (list) list.scrollTop = y;
    });
    box.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      const more = el.closest<HTMLElement>('[data-more]')?.dataset.more;
      if (more !== undefined) { shown.set(more, shown.get(more)! + PAGE); const y = box.querySelector('div[style*="overflow:auto"]')?.scrollTop ?? 0; draw(); const list = box.querySelector('div[style*="overflow:auto"]'); if (list) list.scrollTop = y; return; }
      const act = el.closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'cancel') close();
      if (act === 'back') openAnonymize(host);
      if (act === 'save') void save(items, findings, chosen);
    });
  }

  async function save(items: AnonItem[], findings: AnonFinding[], chosen: Set<string>): Promise<void> {
    try {
      const engine = await getEngine();
      const base = host.title();
      // Окончательные псевдонимы выдаёт таблица соответствия движка: заносим выбранные находки в порядке поиска.
      const final = findings.filter((f) => chosen.has(f.key)).map((f) => ({ ...f, alias: engine.commit(f, `${base}.xlsx`) }));
      const res = buildAnonymized(m, items, final, new Set(final.map((f) => f.key)));
      const files = [
        { name: `${base} (обезличено).xlsx`, bytes: res.xlsx },
        { name: `${base} (обезличено).ensmap.xlsx`, bytes: engine.toEnsmap({ program: 'ENS-Table' }) },
      ];
      const where = await host.save(files);
      if (!where) return;
      box.innerHTML = `<h2>Готово</h2><p>Заменено: ${res.stats.replaced.toLocaleString('ru-RU')}${res.stats.sheetsRenamed ? `, переименовано листов: ${res.stats.sheetsRenamed}` : ''}.</p>
        <p>Записано:<br>${where.map((w) => `<code>${esc(w)}</code>`).join('<br>')}</p>
        <p><b>Таблица соответствия содержит оригиналы.</b> Храните её отдельно и не отправляйте вместе с обезличенным файлом.</p>
        <ul style="font-size:13px;margin:6px 0 6px 18px;padding:0">${res.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
        <div class="rec-actions"><button data-act="close" class="primary">Закрыть</button></div>`;
      box.querySelector('[data-act="close"]')!.addEventListener('click', close);
    } catch (err) {
      host.toast(`Не удалось создать копию: ${String(err)}`);
    }
  }
}
