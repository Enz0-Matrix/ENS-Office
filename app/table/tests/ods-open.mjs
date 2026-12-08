// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-033, шаг ODS-3: открытие .ods собственным разбором в приложении и круг «открыть → сохранить как xlsx → открыть».
// Фикстуры созданы LibreOffice (core/ironcalc/xlsx/tests/ens/ods): basic.ods, styles.ods, orders.ods.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/ods-open.mjs
// (нужен playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const root = fileURLToPath(new globalThis.URL('../../../core/ironcalc/xlsx/tests/ens/', import.meta.url));
const fixtures = fileURLToPath(new globalThis.URL('./fixtures/', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'ens-'));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

async function open(name) {
  const f = join(tmp, name);
  copyFileSync(name.startsWith('demo-heavy') ? join(fixtures, name) : join(root, name.endsWith('.xls') ? 'xls' : 'ods', name), f);
  await page.setInputFiles('#file-input', f);
  await page.waitForFunction((n) => window.__ens.model().getWorksheetsProperties().length > 0 && document.title.includes(n), name.replace(/\.(ods|xls|xlsx)$/, ''), { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(name.startsWith('demo-heavy') ? 2500 : 800);
}
const snapshot = () => page.evaluate(() => {
  const m = window.__ens.model();
  const sheets = m.getWorksheetsProperties();
  return sheets.map((p, s) => {
    const d = m.getSheetDimension(s);
    const rows = [];
    for (let r = 1; r <= d[2]; r++) { const line = []; for (let c = 1; c <= d[3]; c++) line.push(m.getFormattedCellValue(s, r, c)); rows.push(line.join('\t')); }
    return { name: p.name, text: rows.join('\n'), merged: JSON.stringify(m.getMergedCells(s)), frozen: [m.getFrozenRowsCount(s), m.getFrozenColumnsCount(s)] };
  });
});
const roundTrip = () => page.evaluate(async () => {
  const m = window.__ens.model();
  const bytes = m.toXlsx();
  return bytes.length;
});

for (const name of ['basic.ods', 'styles.ods', 'orders.ods', 'formulas.ods', 'basic.xls', 'styles.xls', 'orders.xls', 'formulas.xls']) {
  await open(name);
  const before = await snapshot();
  const lost = await page.evaluate(() => window.__ens.model().lostFeatures?.() ?? []);
  ok(before.length > 0 && before[0].text.length > 10, `${name}: книга открыта (${before.map((s) => s.name).join(', ')})`);
  ok(lost.length > 0, `${name}: потери названы: ${lost.join('; ')}`);
  // круг: сохранить как xlsx, открыть этим же движком, сравнить
  const same = await page.evaluate(async () => {
    const mod = await import('/src/engine.ts');
    const m = window.__ens.model();
    const bytes = m.toXlsx();
    const m2 = mod.openXlsx(bytes, 'круг', window.__ens.locale?.() ?? 'ru');
    const out = [];
    m2.evaluate?.();
    const sheets = m.getWorksheetsProperties();
    sheets.forEach((p, s) => {
      const d = m.getSheetDimension(s);
      for (let r = 1; r <= d[2]; r++) for (let c = 1; c <= d[3]; c++) {
        const a = m.getFormattedCellValue(s, r, c), b = m2.getFormattedCellValue(s, r, c);
        if (a !== b) out.push(`${p.name}!${r},${c}: ${a} / ${b}`);
      }
      if (JSON.stringify(m.getMergedCells(s)) !== JSON.stringify(m2.getMergedCells(s))) out.push(`${p.name}: объединения`);
      if (m.getFrozenRowsCount(s) !== m2.getFrozenRowsCount(s) || m.getFrozenColumnsCount(s) !== m2.getFrozenColumnsCount(s)) out.push(`${p.name}: закрепление`);
    });
    return out;
  });
  ok(same.length === 0, `${name}: открыть → сохранить как xlsx → открыть: значения, объединения, закрепление те же ${same.slice(0, 5).join(' | ')}`);
}

// реальные файлы: demo-heavy.xlsx (исходник) и сохранённые из него .xls и .ods (не из LibreOffice)
const book = (dims) => page.evaluate((dims) => {
  const m = window.__ens.model();
  return m.getWorksheetsProperties().map((p, s) => {
    const d = dims ? dims[s] : m.getSheetDimension(s);
    const v = [], f = [];
    for (let r = 1; r <= d[2]; r++) for (let c = 1; c <= d[3]; c++) { v.push(m.getFormattedCellValue(s, r, c)); f.push(m.getCellContent?.(s, r, c) ?? ''); }
    return { name: p.name, dim: Array.from(d), values: v.join('\u0001'), formulas: f.join('\u0001'), merged: JSON.stringify(m.getMergedCells(s)) };
  });
}, dims);
await open('demo-heavy.xlsx');
await page.evaluate(() => window.__ens.model().evaluate());
const ref = await book();
for (const nm of ['demo-heavy.xls', 'demo-heavy.ods']) {
  const t0 = Date.now();
  await open(nm);
  const ms = Date.now() - t0;
  await page.evaluate(() => window.__ens.model().evaluate());
  const got = await book(ref.map((x) => x.dim)); // та же область, что у исходного (у .ods «использованная область» шире за счёт оформленных пустых ячеек)
  const bad = got.map((s, i) => (s.name !== ref[i]?.name ? `${s.name}: имя` : s.values !== ref[i].values ? `${s.name}: значения` : s.formulas !== ref[i].formulas ? `${s.name}: формулы` : s.merged !== ref[i].merged ? `${s.name}: объединения` : null)).filter(Boolean);
  if (bad.length) {
    const i = got.findIndex((x, k) => x.values !== ref[k].values);
    const a = got[i].values.split('\u0001'), b = ref[i].values.split('\u0001');
    const j = a.findIndex((x, k) => x !== b[k]);
    console.log(`  первое отличие «${got[i].name}», ячейка №${j}: ${JSON.stringify(a[j])} / исходный ${JSON.stringify(b[j])}; ячеек ${a.length}/${b.length}`);
  }
  ok(got.length === ref.length && bad.length === 0, `${nm}: значения, формулы, объединения как в исходном xlsx (${ms} мс с ожиданием) ${bad.join('; ')}`);
}

// время открытия в браузере (WebAssembly) и память страницы
for (const nm of ['demo-heavy.xls', 'demo-heavy.ods']) {
  const b64 = readFileSync(join(fixtures, nm)).toString('base64');
  const r = await page.evaluate(async ([b64, nm]) => {
    const mod = await import('/src/engine.ts');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const t = performance.now();
    const m = mod.openOtherFormat(bytes, nm, 'ru');
    const ms = Math.round(performance.now() - t);
    const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1;
    m.free();
    return { ms, mem };
  }, [b64, nm]);
  ok(r.ms < 20000, `${nm}: открытие в браузере ${r.ms} мс (предел 20000)`);
}

// конкретные значения (.ods и .xls одинаково)
for (const nm of ['styles.ods', 'styles.xls']) {
await open(nm);
const v = await page.evaluate(() => { const m = window.__ens.model(); return { pct: m.getFormattedCellValue(0, 1, 2), date: m.getFormattedCellValue(0, 1, 3), time: m.getFormattedCellValue(0, 1, 4), frozen: [m.getFrozenRowsCount(0), m.getFrozenColumnsCount(0)], bold: m.getCellStyle(0, 2, 3).style.font.b }; });
ok(v.pct.endsWith('%'), `процент: ${v.pct}`);
ok(v.date === '08.12.2026', `дата из формата файла: ${v.date}`);
ok(v.time === '09:05', `время: ${v.time}`);
if (nm.endsWith('.ods')) ok(v.frozen[0] === 2 && v.frozen[1] === 1, `закрепление 2 строки и 1 столбец: ${v.frozen}`);
ok(v.bold === true, `${nm}: жирный шрифт перенесён`);
}
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
if (fails) { console.log(`ПРОВАЛЕНО: ${fails}`); process.exit(1); }
console.log('Всё в порядке');
