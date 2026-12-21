// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 0.1: политика организации в интерфейсе (разбор, объединение, окно и полоса).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/macro-policy.mjs
// (нужен playwright; ENS_CHROMIUM=путь — другой Chromium; ENS_SHOT=папка — снимок окна).
// В браузере файла политики нет: ответ оболочки подставляется через applyPolicyReply.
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
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

const logic = await page.evaluate(async () => {
  const m = await import('/src/macro-policy.ts');
  const pol = (macros, extra = {}) => m.parsePolicy({ policy: { version: 1, macros }, source: '/etc/x', ...extra });
  const user = (level, locs = []) => ({ level, trustedLocations: locs });
  const eff = (u, p) => m.effectiveSecurity(u, p);
  const home = [{ path: '/home/u/m', subfolders: false }];
  return {
    none: m.parsePolicy({ policy: null, source: '' }).strict,
    untrusted: eff(user('enableAll', home), m.parsePolicy({ policy: null, source: '/etc/x', untrusted: true, problem: 'p' })),
    callFail: m.parsePolicy({ policy: null, problem: 'нет команды' }).strict,
    badLevel: pol({ level: 'whatever' }).strict,
    badType: pol({ lockLevel: 'yes' }).strict,
    badPath: pol({ trustedLocations: [{ path: '\\\\srv\\x' }] }).strict,
    v2: m.parsePolicy({ policy: { version: 2 } }).strict,
    unknownOk: pol({ level: 'disableAll', somethingNew: 1 }).strict,
    locked: eff(user('enableAll'), pol({ level: 'disableNotify', lockLevel: true })).level,
    stricterUser: eff(user('disableAll'), pol({ level: 'disableNotify' })).level,
    looserUser: eff(user('enableAll'), pol({ level: 'disableNotify' })).level,
    noEnableAll: eff(user('enableAll'), pol({ allowEnableAll: false })).level,
    noUserLocs: eff(user('disableNotify', home), pol({ allowUserLocations: false, trustedLocations: [{ path: '/srv/m', subfolders: true }] })).trustedLocations.map((l) => l.path),
    bothLocs: eff(user('disableNotify', home), pol({ trustedLocations: [{ path: '/srv/m' }] })).trustedLocations.length,
  };
});
ok(!logic.none, 'политики нет: настройки пользователя');
ok(logic.untrusted.level === 'disableAll' && logic.untrusted.trustedLocations.length === 0, 'непринятый файл: всё выключено, личные доверенные папки не действуют');
ok(logic.callFail && logic.badLevel && logic.badType && logic.badPath && logic.v2, 'ошибка чтения, неверные поля и версия: строгий режим');
ok(!logic.unknownOk, 'неизвестное поле пропускается');
ok(logic.locked === 'disableNotify', 'заблокированный уровень перебивает «включить все»');
ok(logic.stricterUser === 'disableAll' && logic.looserUser === 'disableNotify', 'без блокировки пользователь может только строже');
ok(logic.noEnableAll === 'disableNotify', '«включить все» запрещено администратором');
ok(logic.noUserLocs.join() === '/srv/m' && logic.bothLocs === 2, 'доверенные расположения: свои запрещены или складываются');

const apply = (reply) => page.evaluate(async (r) => (await import('/src/macro-policy.ts')).applyPolicyReply(r), reply);
const open = async () => {
  const f = join(tmp, 'samples.xlsm');
  copyFileSync(samples, f);
  await page.setInputFiles('#file-input', f);
  await page.waitForFunction(() => document.title.includes('samples'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1000);
};
const barVisible = () => page.evaluate(() => { const b = document.getElementById('macro-bar'); return !!b && !b.hidden && b.offsetHeight > 0; });
const dialog = async () => {
  await page.locator('#tabs >> text=Разработчик').click();
  await page.locator('#ribbon >> text=Безопасность макросов').first().click();
  await page.waitForSelector('.macro-security', { timeout: 3000 });
};

await open();
ok(await barVisible(), 'без политики полоса обычная');
await apply({ policy: { version: 1, macros: { level: 'disableAll', lockLevel: true, allowUserLocations: false } }, source: '/etc/ens-office/policy.json' });
await open();
ok(!(await barVisible()), 'политика «отключить без уведомления»: полосы нет');
await dialog();
ok(/задана администратором: \/etc\/ens-office\/policy\.json/.test(await page.textContent('.macro-security')), 'окно сообщает об администраторе и файле');
ok(await page.locator('#macro-level-disableAll').isChecked() && await page.locator('input[name="macro-level"]:disabled').count() === 4, 'уровень отмечен и заблокирован');
ok(await page.locator('#macro-loc-add').count() === 0, 'добавить свою папку нельзя');
if (process.env.ENS_SHOT) await page.screenshot({ path: join(process.env.ENS_SHOT, 'macro-policy.png') });
await page.click('#macro-sec-ok');
ok(await page.evaluate(() => JSON.parse(localStorage.getItem('ens-table.macroSecurity')).level === 'disableNotify'), '«ОК» не записал уровень администратора поверх личного');
await apply({ policy: null, source: '/etc/ens-office/policy.json', untrusted: true, problem: 'файл доступен на запись всем' });
await dialog();
ok(/не принята \(файл доступен на запись всем\)/.test(await page.textContent('.macro-security')), 'непринятая политика показывает причину');
await page.click('#macro-sec-cancel');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
