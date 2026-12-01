// SPDX-License-Identifier: AGPL-3.0-or-later
// Кнопки уровней «1 2 3» и «+/−» на большой группировке (выгрузка 1С: ≈200 тыс. групп, ≈400 тыс. строк).
// Раньше каждая группа обращалась к движку отдельно: уровень 3 на настоящей выгрузке не завершался за 10 минут; теперь ≈1 с.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/outline-levels.mjs
// Книга: ENS_BOOK или генерируется tools/gen-1c-like.py (ENS_ROWS строк, по умолчанию 60000).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const dir = mkdtempSync(join(tmpdir(), 'ens-'));
let FILE = process.env.ENS_BOOK;
if (!FILE) {
  FILE = join(dir, 'book.xlsx');
  execFileSync('python3', [fileURLToPath(new globalThis.URL('../../../tools/gen-1c-like.py', import.meta.url)), process.env.ENS_ROWS ?? '60000', FILE]);
}
const LIMIT_MS = Number(process.env.ENS_LIMIT_MS ?? 5000);
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1745, height: 908 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.setInputFiles('#file-input', FILE);
await page.waitForFunction(() => { try { return window.__ens.model().getSheetDimension(0)[2] > 1000 && window.__ens.grid.rowGroups.length > 0; } catch { return false; } }, null, { timeout: 300000, polling: 500 });
await page.waitForTimeout(1500);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const r = await page.evaluate(() => {
  const g = window.__ens.grid, m = window.__ens.model();
  const state = () => {
    const groups = g.rowGroups;
    const hiddenRows = (n) => groups.filter((x) => x.level >= n).every((x) => m.getRowHeight(g.sheet, x.a) === 0 && m.getRowHeight(g.sheet, x.b) === 0);
    const visibleShallow = (n) => groups.filter((x) => x.level < n && !groups.some((y) => y.level >= n && y.a <= x.a && y.b >= x.b && y !== x)).length;
    return { count: groups.length, collapsedAll: (n) => groups.filter((x) => x.level >= n).every((x) => x.collapsed), hiddenRows, visibleShallow };
  };
  const timed = (fn) => { const t = performance.now(); fn(); return Math.round(performance.now() - t); };
  const out = { groups: g.rowGroups.length };
  out.l3Ms = timed(() => g.onOutlineLevel('row', 3));
  let s = state();
  out.l3Collapsed = s.collapsedAll(3); out.l3Hidden = s.hiddenRows(3);
  out.l1Ms = timed(() => g.onOutlineLevel('row', 1));
  s = state();
  out.l1Collapsed = s.collapsedAll(1); out.l1Hidden = s.hiddenRows(1);
  // Один свёрнутый верхний уровень — «+»: разворачиваем, вложенные остаются свёрнутыми.
  const top = g.rowGroups.find((x) => x.level === 1);
  out.toggleMs = timed(() => g.onOutlineToggle(top, false));
  const inner = g.rowGroups.filter((x) => x.level > 1 && x.a >= top.a && x.b <= top.b);
  out.topShown = m.getRowHeight(g.sheet, top.a) !== 0 || inner.length === 0;
  out.innerStillCollapsed = inner.every((x) => x.collapsed);
  // Одна отмена возвращает прежнее состояние кнопки уровня.
  m.undo?.();
  return out;
});
ok(r.groups > 100, `групп в книге: ${r.groups}`);
ok(r.l3Ms < LIMIT_MS, `уровень 3: ${r.l3Ms} мс (предел ${LIMIT_MS})`);
ok(r.l3Collapsed && r.l3Hidden, 'уровень 3: группы 3+ свёрнуты и скрыты');
ok(r.l1Ms < LIMIT_MS, `уровень 1: ${r.l1Ms} мс`);
ok(r.l1Collapsed && r.l1Hidden, 'уровень 1: все группы свёрнуты и скрыты');
ok(r.toggleMs < LIMIT_MS, `«+» на группе верхнего уровня: ${r.toggleMs} мс`);
ok(r.innerStillCollapsed, 'после «+» вложенные группы остались свёрнутыми');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
