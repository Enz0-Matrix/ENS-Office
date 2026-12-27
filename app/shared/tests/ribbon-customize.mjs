// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Настроить ленту» (ADR-043, этап 2) во всех редакторах. Запуск из корня репозитория, после npm ci в
// app/table, app/text, app/slides, app/pdf (для Table ещё npm run engine):
//   node app/shared/tests/ribbon-customize.mjs [table text slides pdf]
// ENS_CHROMIUM задаёт браузер, SHOTS=папка сохраняет снимки.
import { spawn, execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RIBBON_PRESETS } from '../src/ribbon-presets.ts';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const PORTS = { table: 5291, text: 5292, slides: 5293, pdf: 5294 };
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
console.log(`Chromium ${browser.version()}`);
let fails = 0, count = 0;

for (const app of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PORTS)) {
  const root = join(apps, app);
  const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORTS[app]), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'pipe' });
  await new Promise((res, rej) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
    server.on('exit', () => rej(new Error('vite не запустился')));
    setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
  });
  const ok = (cond, what) => { count++; if (!cond) fails++; if (!cond) console.log(`  FAIL ${app}: ${what}`); };
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  try {
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const url = `http://127.0.0.1:${PORTS[app]}/`;
    const ready = async () => {
      await p.waitForSelector('#ribbon .group', { timeout: 60000 });
      await p.waitForTimeout(800);
      // Окна при запуске (заставка, «Что нового») мешают щелчкам.
      await p.evaluate(() => document.querySelectorAll('.splash, .overlay:not([hidden]), [class*="whatsnew"], [class*="whats-new"]').forEach((e) => e.remove()));
    };
    await p.goto(url); await ready();
    const tabs = () => p.locator('#tabs .tab:not(.file):visible').allTextContents();
    const groups = () => p.locator('#ribbon .group-name').allTextContents();
    const key = `ens-${app}.ribbonLayout`;
    const stored = () => p.evaluate((k) => localStorage.getItem(k), key);
    const openDialog = async () => {
      await p.locator('#ribbon').click({ button: 'right', position: { x: 4, y: 4 } });
      await p.locator('.ribbon-menu-item', { hasText: 'Настроить ленту' }).click();
      await p.waitForSelector('.ribcust');
    };
    const row = (text, level) => p.locator(`.ribcust .tree .ribcust-row.l${level}`).filter({ hasText: text }).first();
    const click = (cls) => p.locator(`.ribcust button.${cls}`).click();
    const button = (name) => p.locator('.ribcust button', { hasText: name }).click();

    const tabs0 = await tabs(), groups0 = await groups();
    const html0 = await p.locator('#ribbon .group').evaluateAll((g) => g.map((x) => x.querySelector('.items').className + ':' + x.querySelectorAll('[data-command]').length).join('|'));

    // Отмена не меняет ничего.
    await openDialog();
    await row(groups0[0], 1).locator('input').uncheck();
    await button('Отмена');
    ok((await groups()).join() === groups0.join() && (await stored()) === null, '«Отмена» ничего не меняет');

    // Скрыть первую группу, переставить вторую вкладку на первое место, своя вкладка с командой.
    await openDialog();
    ok((await p.locator('.ribcust .remove').isDisabled()), 'встроенную вкладку удалить нельзя');
    await row(groups0[0], 1).locator('input').uncheck();
    await row(tabs0[1], 0).click();
    await click('up');
    await button('Новая вкладка');
    await row('Новая вкладка', 0).click();
    await p.locator('.ribcust input[type="text"]').fill('Моё');
    await row('Новая группа', 1).click();
    await p.locator('.ribcust input[type="text"]').fill('Частое');
    await p.locator('.ribcust input[type="search"]').fill('тема');
    const cmd = p.locator('.ribcust .source .ribcust-row[data-id="view.theme"]');
    await cmd.click();
    await click('add');
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-dialog.png`) });
    await button('ОК');
    const tabs1 = await tabs();
    ok(tabs1[0] === tabs0[1] && tabs1.includes('Моё') && tabs1.length === tabs0.length + 1, `порядок вкладок: ${tabs1}`);
    await p.locator('#tabs .tab', { hasText: tabs0[0] }).click();
    ok(!(await groups()).includes(groups0[0]), `группа скрыта: ${await groups()}`);
    await p.locator('#tabs .tab', { hasText: 'Моё' }).click();
    ok((await groups()).join() === 'Частое', `своя группа: ${await groups()}`);
    ok(await p.locator('#ribbon .items.custom [data-command="view.theme"]').isVisible(), 'команда в своей группе видна');
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-custom.png`) });
    await p.locator('#ribbon [data-command="view.theme"]').click();
    await p.keyboard.press('Escape');

    // После перезапуска настройка на месте.
    await p.reload(); await ready();
    ok((await tabs()).join() === tabs1.join(), `после перезапуска: ${await tabs()}`);

    // Сброс возвращает ленту по умолчанию.
    await openDialog();
    await click('reset');
    await button('ОК');
    await p.locator('#tabs .tab', { hasText: tabs0[0] }).click();
    const html2 = await p.locator('#ribbon .group').evaluateAll((g) => g.map((x) => x.querySelector('.items').className + ':' + x.querySelectorAll('[data-command]').length).join('|'));
    ok((await tabs()).join() === tabs0.join() && (await groups()).join() === groups0.join() && html2 === html0 && (await stored()) === null, `сброс: ${await tabs()} / ${await groups()}`);
    // Готовые виды: все названные вкладки и группы есть в приложении, ничего не пропадает, свои группы остаются.
    const tree = () => p.locator('.ribcust .tree .ribcust-row:not(.l2)').allTextContents();
    await openDialog();
    const builtIn = await tree();
    for (const preset of RIBBON_PRESETS[app]) {
      await p.locator('.ribcust-view select').selectOption(preset.id);
      const now = await tree();
      ok(builtIn.every((x) => now.includes(x)), `${preset.id}: ничего не пропало`);
      for (const list of Object.values(preset.groups)) {
        for (const g of list) ok(now.includes(typeof g === 'string' ? g : `${g.name} (своя)`), `${preset.id}: нет группы ${JSON.stringify(g)}`);
      }
      await button('ОК');
      await p.locator('#tabs .tab', { hasText: tabs0[0] }).click();
      const home = preset.groups.home.map((g) => (typeof g === 'string' ? g : g.name));
      ok((await groups()).join() === home.join(), `${preset.id}: «Главная» ${await groups()}`);
      const off = await p.locator('#ribbon .items.custom [data-command]').count();
      ok(off === (preset.id === 'libreoffice' ? 4 : 0), `${preset.id}: кнопок в своей группе ${off}`);
      ok((await tabs()).length === tabs0.length, `${preset.id}: вкладки ${await tabs()}`);
      if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-${preset.id}.png`) });
      await openDialog();
      ok((await p.locator('.ribcust-view select').inputValue()) === preset.id, `${preset.id}: выбранный вид запомнен`);
    }
    // Своя группа переживает смену вида.
    await row(groups0[0], 1).click();
    await button('Новая группа');
    await p.locator('.ribcust input[type="text"]').fill('Моя');
    await p.locator('.ribcust-view select').selectOption('libreoffice');
    await p.locator('.ribcust-view select').selectOption('default');
    ok((await tree()).filter((x) => x === 'Моя (своя)').length === 1 && !(await tree()).includes('Стандартная (своя)'), 'своя группа остаётся, группа заготовки уходит');
    await click('reset');
    ok((await p.locator('.ribcust-view select').inputValue()) === 'default', 'после сброса вид по умолчанию');
    await button('ОК');
    ok((await stored()) === null && (await groups()).join() === groups0.join(), 'вид по умолчанию не хранится');
    // Экспорт и импорт: файл переносит ленту и панель; чужой файл ничего не меняет.
    await openDialog();
    await row(groups0[0], 1).locator('input').uncheck();
    const [download] = await Promise.all([p.waitForEvent('download'), click('export')]);
    const exported = readFileSync(await download.path(), 'utf8');
    ok(download.suggestedFilename() === `ens-${app}-ribbon.json` && JSON.parse(exported).app === app, `экспорт: ${download.suggestedFilename()}`);
    await button('Отмена');
    const load = async (name, text) => {
      await p.locator('.ribcust input[type="file"]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
      await p.waitForFunction(() => /Загружено|не файл/.test(document.querySelector('.ribcust-note').textContent));
      return p.locator('.ribcust-note').textContent();
    };
    await openDialog();
    ok((await load('мусор.json', '{"a":1}')).includes('не файл настройки'), 'чужой файл отклонён');
    ok(await row(groups0[0], 1).locator('input').isChecked(), 'чужой файл ничего не изменил');
    ok((await load('моя.json', exported)).includes('Загружено') && !(await row(groups0[0], 1).locator('input').isChecked()), 'импорт в черновик');
    ok((await stored()) === null, 'до «ОК» не записано');
    await button('ОК');
    await p.locator('#tabs .tab', { hasText: tabs0[0] }).click();
    ok(!(await groups()).includes(groups0[0]), `импорт применён: ${await groups()}`);
    await openDialog();
    ok((await load('другой.json', JSON.stringify({ app: 'иной', version: 1, qat: ['edit.undo'] }))).includes('другого редактора'), 'файл другого редактора');
    await button('ОК');
    ok(JSON.stringify(JSON.parse(await stored()).qat) === '["edit.undo"]' && (await groups()).join() === groups0.join(), 'панель из файла записана, лента по умолчанию');
    await p.evaluate((k) => localStorage.removeItem(k), key);
    await p.reload(); await ready();
    ok(!errors.length, `ошибки страницы: ${errors.join('; ')}`);
  } catch (e) {
    fails++; count++;
    console.log(`  FAIL ${app}: ${e.message.split('\n').slice(0, 6).join(' ')}`);
  } finally {
    await context.close();
    server.kill();
  }
  console.log(`${app}: готово`);
}
await browser.close();
console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
