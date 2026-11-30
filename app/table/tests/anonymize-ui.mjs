// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка окна «Обезличить документ» (ADR-021, этап 3). Движок правил здесь пробный (регулярные выражения).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/anonymize-ui.mjs
// (нужен playwright: npm i --no-save playwright).
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

await page.evaluate(async () => {
  const m = window.__ens.model();
  const A = await import('/src/anonymize-ui.ts');
  const set = (r, c, v) => m.setUserInput(0, r, c, v);
  set(1, 1, 'ФИО'); set(1, 2, 'Телефон'); set(1, 3, 'Флаг');
  set(2, 1, 'Петров Пётр'); set(2, 2, '8 912 345-67-89'); set(2, 3, '=ЕСЛИ(A2="Петров Пётр";1;0)');
  set(3, 1, 'Сидорова Анна'); set(3, 2, 'a@example.com'); set(3, 3, '=A3&" — ок"');
  m.evaluate();
  window.__saved = null; window.__scanCalls = 0;
  const rules = [['ФИО', /(?:Петров Пётр|Сидорова Анна)/g], ['Телефон', /8 \d{3} \d{3}-\d{2}-\d{2}/g], ['Email', /[\w.]+@[\w.]+/g]];
  const alias = new Map(), count = {};
  const engine = {
    scan(items) {
      return items.flatMap((it) => it.hint === 'phone' ? [{ key: `${it.id}#0`, itemId: it.id, category: 'phone', label: 'Телефон', start: 0, end: it.text.length, original: it.text, alias: 'Телефон 1' }]
        : rules.flatMap(([label, re]) => [...it.text.matchAll(re)].map((x) => {
          const k = label + x[0]; if (!alias.has(k)) { count[label] = (count[label] ?? 0) + 1; alias.set(k, `${label === 'ФИО' ? 'Лицо' : label} ${count[label]}`); }
          return { key: `${it.id}#${x.index}`, itemId: it.id, category: label, label: label === 'ФИО' ? 'Лицо' : label, start: x.index, end: x.index + x[0].length, original: x[0], alias: alias.get(k), inFormula: it.inFormula };
        })));
    },
    async scanAsync(items) { window.__scanCalls++; return this.scan(items); },
    commit: (f) => f.alias, toEnsmap: () => new Uint8Array([1, 2, 3]),
  };
  A.openAnonymize({ model: () => m, title: () => 'Тест', engine: async () => engine, save: async (files) => { window.__saved = files.map((f) => ({ name: f.name, size: f.bytes.length })); window.__savedBytes = files.map((f) => Array.from(f.bytes)); return files.map((f) => f.name); }, toast: (t) => { window.__toast = t; }, focus: () => {} });
});
const modal = page.locator('#recovery .modal');
ok(await modal.locator('h2').innerText() === 'Обезличить документ', 'окно открылось');
await modal.getByRole('button', { name: 'Найти' }).click();
await page.waitForSelector('#recovery details');
const h2 = await modal.locator('h2').innerText();
ok(/Найдено: \d+/.test(h2), `находки показаны: ${h2}`);
ok(await page.evaluate(() => window.__scanCalls) === 1, 'поиск шёл через scanAsync');
const checked = await modal.locator('[data-key]:checked').count(), all = await modal.locator('[data-key]').count();
ok(all > checked && checked > 0, `находки в формулах не отмечены по умолчанию (${checked} из ${all})`);
ok(/Лицо/.test(await modal.innerText()) && /Телефон/.test(await modal.innerText()) && /Email/.test(await modal.innerText()), 'группы по категориям');
// снять одну находку и сохранить
await modal.locator('[data-key]:checked').first().click();
await modal.getByRole('button', { name: 'Создать копию…' }).click();
await page.waitForFunction(() => window.__saved);
const saved = await page.evaluate(() => window.__saved);
ok(saved.length === 2 && saved[0].name === 'Тест (обезличено).xlsx' && saved[1].name === 'Тест (обезличено).ensmap.xlsx', `записаны два файла: ${saved.map((f) => f.name)}`);
ok(/Готово/.test(await modal.locator('h2').innerText()) && /оригиналы/.test(await modal.innerText()), 'итоговое окно с предупреждением о файле соответствия');
ok(/не гарантирует/.test(await modal.innerText()), 'честное предупреждение о неполноте');
const out = await page.evaluate(async () => {
  const E = await import('/src/engine.ts');
  const o = E.openXlsx(new Uint8Array(window.__savedBytes[0]), 'x.xlsx', 'ru');
  const src = window.__ens.model();
  return { a2: o.getCellContent(0, 2, 1), a3: o.getCellContent(0, 3, 1), f2: o.getCellContent(0, 2, 3), srcA2: src.getCellContent(0, 2, 1) };
});
ok(out.srcA2 === 'Петров Пётр', 'исходная книга не изменилась');
ok(out.a2 !== 'Петров Пётр' || out.a3 !== 'Сидорова Анна', `в копии замены есть: ${out.a2} / ${out.a3}`);
ok(/Петров Пётр/.test(out.f2), `находка внутри формулы не заменена (не была отмечена): ${out.f2}`);
await page.locator('#recovery .rec-actions button.primary').click();
// режим «по столбцам»
await page.evaluate(async () => { const A = await import('/src/anonymize-ui.ts'); window.__saved = null; A.openAnonymize({ model: () => window.__ens.model(), title: () => 'Тест', engine: async () => ({ commit: (f) => f.alias, toEnsmap: () => new Uint8Array([1]), scan: (items) => items.map((it) => ({ key: `${it.id}#0`, itemId: it.id, category: it.hint, label: it.hint === 'phone' ? 'Телефон' : 'Лицо', start: 0, end: it.text.length, original: it.text, alias: 'X ' + it.id })) }), save: async (f) => { window.__saved = f.map((x) => x.name); return window.__saved; }, toast: (t) => { window.__toast = t; }, focus: () => {} }); });
await modal.locator('[name="mode"][value="columns"]').click();
await modal.getByRole('button', { name: 'Найти' }).click();
await page.waitForTimeout(200);
ok(/Отметьте/.test(await page.evaluate(() => window.__toast ?? '')), 'без выбранных столбцов — подсказка');
await modal.locator('[data-f="extras"]').click(); await modal.locator('[data-col="1"]').click(); await modal.locator('[data-hint="1"]').selectOption('phone');
await modal.getByRole('button', { name: 'Найти' }).click();
await page.waitForSelector('#recovery details');
ok(/Найдено: 2/.test(await modal.locator('h2').innerText()), `по столбцам: заменено значение целиком, находок ${await modal.locator('h2').innerText()}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
