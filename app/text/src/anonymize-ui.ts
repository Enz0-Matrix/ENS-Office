// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Обезличивание» (Проверка → Обезличить): поиск, список найденного с выбором, новый файл «… (обезличено).docx».
// Исходный документ не меняется и не перезаписывается (CLAUDE.md, «Данные пользователя»).

import type { Node as PMNode } from 'prosemirror-model';
import { isDesktop } from '../../shared/src/platform';
import { pickSave, saveFile } from '../../shared/src/mobile';
import {
  Anonymizer, AUTO_CATEGORIES, COMPLETENESS_WARNING, LABELS, parseWordList,
  type Category, type Finding,
} from '../../shared/src/anonymize';
import { collect, KIND_LABEL, type Collected } from './anonymize';
import { exportDocx, type DocMeta } from './docx';
import { dialog, el, toast } from './ui';

export interface AnonHost {
  doc: () => PMNode;
  meta: () => DocMeta;
  name: () => string;
}

const WORDS_KEY = 'ens-text.anonymize.words';
const CAT_HINT: Record<string, string> = {
  fio: 'ФИО (по отчеству, «Фамилия И. О.» и словарю)',
  phone: 'Телефоны',
  email: 'Электронная почта',
  passport: 'Паспорт',
  snils: 'СНИЛС',
  inn: 'ИНН',
  card: 'Номера банковских карт',
  address: 'Адреса',
  plate: 'Госномера автомобилей и прицепов',
  place: 'Населённые пункты («г. Ростов», «п. Дубовка»)',
  unit: 'Подразделения и филиалы (РСУ, УГГ, АТУ, «Филиал …»)',
  org: 'Организации (…газ и свои названия)',
  equipment: 'Техника (КамАЗ, МАЗ, JCB и т. п.)',
};

function loadWords(): string {
  try { return localStorage.getItem(WORDS_KEY) ?? ''; } catch { return ''; }
}
function saveWords(v: string): void {
  try { localStorage.setItem(WORDS_KEY, v); } catch { /* без хранилища список не запоминается */ }
}

/** Записывает новый файл: в настольной версии через окно «Сохранить как», в браузере — скачиванием. */
async function saveCopy(fileName: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  if (isDesktop) {
    const path = await pickSave(fileName);
    if (!path) return false;
    // Путь выбран пользователем в окне системы (замена существующего файла подтверждена там же).
    await saveFile(path, bytes, 0, true);
    return true;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}

export function anonymizeDialog(host: AnonHost): void {
  dialog((box, close) => {
    box.classList.add('anon-modal');
    const baseName = host.name().replace(/\.docx$/i, '');
    const checks = new Map<Category, HTMLInputElement>();
    const catsBox = el('div', { class: 'anon-cats' });
    for (const c of AUTO_CATEGORIES) {
      const cb = el('input', { type: 'checkbox', checked: true });
      checks.set(c, cb);
      catsBox.append(el('label', { class: 'anon-cat' }, cb, el('span', { textContent: CAT_HINT[c] ?? LABELS[c] })));
    }
    const words = el('textarea', { rows: 4, placeholder: 'Свои слова и названия, по одному в строке.\nЗамена — после «;», например: Секретный проект;Проект X', value: loadWords() });
    const body = el('div', { class: 'anon-body' });
    const actions = el('div', { class: 'dlg-actions' });

    const warn = (): HTMLElement => el('p', { class: 'anon-warn', textContent: COMPLETENESS_WARNING });

    const showSetup = () => {
      body.replaceChildren(
        el('p', { textContent: 'Найдём в документе персональные данные и заменим их псевдонимами («Лицо 1», «Телефон 1»). Исходный файл не изменится: результат сохраняется отдельным файлом.' }),
        catsBox,
        el('label', { textContent: 'Свои слова и названия' }),
        words,
        warn(),
      );
      actions.replaceChildren(
        el('button', { textContent: 'Отмена', onclick: close }),
        el('button', { class: 'primary', textContent: 'Найти', onclick: () => run() }),
      );
    };

    const run = () => {
      saveWords(words.value);
      const cats = AUTO_CATEGORIES.filter((c) => checks.get(c)!.checked);
      const col: Collected = collect(host.doc(), host.meta());
      const an = new Anonymizer();
      const found = an.scan(col.items, { categories: cats, words: parseWordList(words.value) });
      showResults(col, an, found);
    };

    const showResults = (col: Collected, an: Anonymizer, found: Finding[]) => {
      const selected = new Set(Anonymizer.defaultSelection(found).map((f) => f.key));
      const list = el('div', { class: 'anon-list' });
      const summary = el('div', { class: 'anon-summary' });
      const mapFile = el('input', { type: 'checkbox', checked: true });
      const refresh = () => { summary.textContent = `Найдено: ${found.length}. К замене выбрано: ${selected.size}.`; };
      const groups = new Map<string, Finding[]>();
      for (const f of found) (groups.get(f.label) ?? groups.set(f.label, []).get(f.label)!).push(f);
      for (const [label, fs] of groups) {
        list.append(el('h3', { textContent: `${label} (${fs.length})` }));
        for (const f of fs) {
          const cb = el('input', { type: 'checkbox', checked: selected.has(f.key) });
          cb.addEventListener('change', () => { if (cb.checked) selected.add(f.key); else selected.delete(f.key); refresh(); });
          const where = KIND_LABEL[col.where.get(f.itemId) ?? 'text'] ?? '';
          list.append(el('label', { class: 'anon-row' },
            cb,
            el('span', { class: 'anon-orig', textContent: f.original }),
            el('span', { class: 'anon-arrow', textContent: '→' }),
            el('span', { class: 'anon-alias', textContent: f.alias }),
            el('span', { class: 'anon-where', textContent: f.inFormula ? `${where}, внутри формулы` : where }),
          ));
        }
      }
      if (!found.length) list.append(el('p', { textContent: 'Ничего не найдено. Это не значит, что в документе нет персональных данных: проверьте его сами.' }));
      const toggleAll = (on: boolean) => {
        selected.clear();
        if (on) for (const f of found) selected.add(f.key);
        list.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((c) => { c.checked = on; });
        refresh();
      };
      refresh();
      body.replaceChildren(
        summary,
        el('div', { class: 'anon-tools' },
          el('button', { textContent: 'Выбрать всё', onclick: () => toggleAll(true) }),
          el('button', { textContent: 'Снять выбор', onclick: () => toggleAll(false) })),
        list,
        el('label', { class: 'anon-cat' }, mapFile, el('span', { textContent: 'Сохранить файл соответствия (.ensmap.xlsx): в нём оригиналы, храните его отдельно и не передавайте вместе с документом' })),
        warn(),
        el('p', { class: 'anon-note', textContent: `Не обрабатываются: ${col.notCovered.join(', ')}. Свойства исходного файла и история версий в новый файл не переносятся.` }),
      );
      const create = el('button', { class: 'primary', textContent: 'Создать копию…' });
      create.addEventListener('click', async () => {
        create.disabled = true;
        try {
          const picked = found.filter((f) => selected.has(f.key));
          const out = col.build(picked, an, `${baseName}.docx`);
          const docBytes = exportDocx(out.doc, out.meta, `${baseName} (обезличено)`, '');
          const ok = await saveCopy(`${baseName} (обезличено).docx`, docBytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
          if (!ok) { create.disabled = false; return; }
          if (mapFile.checked && an.mapping.size) {
            // Браузер спрашивает разрешение на вторую загрузку подряд: даём первой завершиться.
            if (!isDesktop) await new Promise((r) => setTimeout(r, 500));
            await saveCopy(`${baseName}.ensmap.xlsx`, an.toEnsmap(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          }
          close();
          toast(`Создана копия «${baseName} (обезличено).docx», замен: ${out.replaced}. Исходный документ не изменён.`);
        } catch (err) {
          create.disabled = false;
          toast(`Не удалось создать копию: ${(err as Error).message}. Исходный документ не изменён.`);
        }
      });
      actions.replaceChildren(
        el('button', { textContent: 'Назад', onclick: showSetup }),
        el('button', { textContent: 'Закрыть', onclick: close }),
        create,
      );
    };

    box.append(el('h2', { textContent: 'Обезличивание' }), body, actions);
    showSetup();
  });
}
