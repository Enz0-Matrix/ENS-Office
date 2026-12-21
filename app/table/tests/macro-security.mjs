// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 0.1: уровни безопасности макросов и доверенные расположения (как в Office).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/macro-security.mjs
// (нужен playwright; ENS_CHROMIUM=путь — другой Chromium; ENS_SHOT=папка — снимок окна).
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const samples = fileURLToPath(new globalThis.URL('./macros/samples.xlsm', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'ens-'));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let confirmed = 0;
page.on('dialog', (d) => { confirmed++; void d.accept(); });
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// 1. Чистая логика решений и путей.
const logic = await page.evaluate(async () => {
  const m = await import('/src/macro-security.ts');
  const loc = (path, subfolders = false) => ({ path, subfolders });
  const base = { level: 'disableNotify', trustedLocations: [loc('/home/u/macros'), loc('C:\\Macros', true)] };
  return {
    def: m.decideMacros(m.DEFAULT_SECURITY, '/home/u/a.xlsm').kind,
    trusted: m.decideMacros(base, '/home/u/macros/a.xlsm'),
    notNested: m.decideMacros(base, '/home/u/macros/sub/a.xlsm').kind,
    winSub: m.decideMacros(base, 'c:\\macros\\2026\\a.xlsm').why,
    winCase: m.inTrustedLocation('C:\\MACROS\\a.xlsm', base.trustedLocations),
    otherDrive: m.inTrustedLocation('D:\\Macros\\a.xlsm', base.trustedLocations),
    sibling: m.inTrustedLocation('/home/u/macros2/a.xlsm', base.trustedLocations),
    network: m.inTrustedLocation('\\\\srv\\share\\a.xlsm', [loc('\\\\srv\\share', true)]),
    dotdot: m.isTrustablePath('/home/u/../etc'),
    noPath: m.decideMacros(base, undefined).kind,
    silent: m.decideMacros({ level: 'disableAll', trustedLocations: [] }, '/x/a.xlsm').kind,
    signed: m.decideMacros({ level: 'signedOnly', trustedLocations: [] }, '/x/a.xlsm').kind,
    all: m.decideMacros({ level: 'enableAll', trustedLocations: [] }, undefined).kind,
  };
});
ok(logic.def === 'ask', 'по умолчанию: отключить с уведомлением');
ok(logic.trusted.kind === 'on' && logic.trusted.why === 'trusted-location', 'файл в доверенной папке: включено');
ok(logic.notNested === 'ask', 'вложенная папка без флага: не доверенная');
ok(logic.winSub === 'trusted-location', 'Windows: вложенная папка с флагом, регистр не важен');
ok(logic.winCase && !logic.otherDrive && !logic.sibling, 'другой диск и соседняя папка с похожим именем не доверенные');
ok(!logic.network, 'сетевой путь не доверяется');
ok(!logic.dotdot, 'путь с «..» не принимается');
ok(logic.noPath === 'ask' && logic.silent === 'off-silent' && logic.signed === 'ask' && logic.all === 'on', 'уровни: без пути, без уведомления, подписанные, все');

// 2. Окно и полоса.
const open = async () => {
  const f = join(tmp, 'samples.xlsm');
  copyFileSync(samples, f);
  await page.setInputFiles('#file-input', f);
  await page.waitForFunction(() => document.title.includes('samples'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1000);
};
const barVisible = () => page.evaluate(() => { const b = document.getElementById('macro-bar'); return !!b && !b.hidden && b.offsetHeight > 0; });
await open();
ok(await barVisible(), 'уровень по умолчанию: полоса показана');
await page.click('#macro-bar-options');
ok(await page.locator('.macro-security').count() === 1, 'кнопка «Параметры…» открывает окно безопасности');
ok(await page.locator('#macro-level-disableNotify').isChecked(), 'отмечен уровень с уведомлением');
await page.fill('#macro-loc-path', '\\\\server\\share');
await page.click('#macro-loc-add');
ok(/Нужен полный путь/.test(await page.textContent('.macro-sec-msg')), 'сетевая папка не добавляется');
await page.fill('#macro-loc-path', '/home/user/macros');
await page.check('#macro-loc-sub');
await page.click('#macro-loc-add');
ok(/home\/user\/macros \(с вложенными/.test(await page.textContent('.macro-sec-list')), 'локальная папка добавлена');
await page.check('#macro-level-disableAll');
if (process.env.ENS_SHOT) await page.screenshot({ path: join(process.env.ENS_SHOT, 'macro-security.png') });
await page.click('#macro-sec-ok');
ok(!(await barVisible()), '«Отключить без уведомления»: полоса скрыта сразу');
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ens-table.macroSecurity')));
ok(saved.level === 'disableAll' && saved.trustedLocations.length === 1 && saved.trustedLocations[0].subfolders === true, 'настройки сохранены');
await open();
ok(!(await barVisible()), 'после повторного открытия полосы нет');
// «Включить все» требует подтверждения.
await page.locator('#tabs >> text=Разработчик').click();
await page.locator('#ribbon >> text=Безопасность макросов').first().click();
await page.waitForSelector('.macro-security', { timeout: 3000 });
ok(true, 'кнопка «Безопасность макросов» на вкладке «Разработчик» открывает окно');
await page.check('#macro-level-enableAll');
await page.click('#macro-sec-ok');
ok(confirmed === 1, 'уровень «включить все» просит подтверждение');
ok((await page.evaluate(() => JSON.parse(localStorage.getItem('ens-table.macroSecurity')).level)) === 'enableAll', 'уровень «включить все» сохранён после подтверждения');
// Вернуть настройки по умолчанию.
await page.evaluate(() => localStorage.removeItem('ens-table.macroSecurity'));
await open();
ok(await barVisible(), 'настройки сброшены: снова полоса');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
