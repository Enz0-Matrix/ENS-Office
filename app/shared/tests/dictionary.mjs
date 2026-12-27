// SPDX-License-Identifier: AGPL-3.0-or-later
// Общий словарь орфографии и окно «Словарь» в ENS-Text, ENS-Slides, ENS-Dialog. Запуск из корня репозитория,
// после npm ci в app/text, app/slides, app/dialog: node app/shared/tests/dictionary.mjs [text slides dialog]
// ENS_CHROMIUM задаёт браузер, SHOTS=папка сохраняет снимки.
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const PORTS = { text: 5321, slides: 5322, dialog: 5323 };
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
  const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`  FAIL ${app}: ${what}`); } };
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  try {
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const url = `http://127.0.0.1:${PORTS[app]}/`;
    const ready = async () => {
      await p.waitForSelector('#ribbon .group', { timeout: 60000 });
      await p.waitForTimeout(1200);
      await p.evaluate(() => document.querySelectorAll('.splash, .overlay:not([hidden]):not(#dialog), [class*="whatsnew"], [class*="whats-new"]').forEach((e) => e.remove()));
    };
    // Слова из прежнего словаря ENS-Text и из общего (так их писали редакторы без окна: строчными).
    await p.goto(url); await ready();
    await p.evaluate(() => {
      localStorage.setItem('ens-text.dict', JSON.stringify(['Зюзюкин', 'ЕНСОфис']));
      localStorage.setItem('ens.proof.words', JSON.stringify(['ансофт', 'енсофис']));
    });
    await p.reload(); await ready();
    const open = async () => {
      if (app === 'dialog') await p.click('#dict');
      else {
        await p.locator('#tabs .tab', { hasText: app === 'text' ? 'Проверка' : 'Вид' }).click();
        await p.locator('#ribbon [data-command="review.dictionary"]').click();
      }
      await p.waitForSelector('.dict-list');
    };
    const rows = () => p.locator('.dict-row span').allTextContents();
    const input = () => p.locator('.dict-list').locator('xpath=..').locator('input[type="text"]');
    const stored = (k) => p.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]'), k);
    await open();
    ok((await rows()).join() === 'ансофт,ЕНСОфис,Зюзюкин', `слова обоих словарей на месте, без повторов: ${await rows()}`);

    await input().fill('Пупкин');
    await input().press('Enter');
    const added = await rows();
    ok(['Пупкин', 'Пупкина', 'Пупкиным'].every((w) => added.includes(w)), `фамилия добавлена со всеми формами: ${added}`);
    await p.locator('.dict-row', { hasText: 'ансофт' }).locator('button').click();
    ok(!(await rows()).includes('ансофт'), 'слово удалено');
    for (const k of ['ens.proof.words', 'ens-text.dict']) {
      const v = await stored(k);
      ok(v.includes('Пупкин') && v.includes('Зюзюкин') && !v.includes('ансофт'), `${k}: ${v}`);
    }
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-dict.png`) });
    await p.keyboard.press('Escape');
    ok(!(await p.locator('.dict-list').isVisible()), 'Esc закрывает окно');

    await p.reload(); await ready();
    await open();
    ok((await rows()).includes('Пупкину') && !(await rows()).includes('ансофт'), `после перезапуска: ${await rows()}`);
    // Старая версия программы дописала слово в прежний словарь: оно подхватывается.
    await p.evaluate(() => localStorage.setItem('ens-text.dict', JSON.stringify([...JSON.parse(localStorage.getItem('ens-text.dict')), 'Откатов'])));
    await p.keyboard.press('Escape');
    await p.reload(); await ready();
    await open();
    ok((await rows()).includes('Откатов') && (await rows()).includes('Пупкин'), `после отката: ${await rows()}`);
    await p.keyboard.press('Escape');
    // Испорченная запись не теряется бесследно.
    await p.evaluate(() => localStorage.setItem('ens.proof.words', '{обрыв'));
    await p.reload(); await ready();
    ok((await p.evaluate(() => localStorage.getItem('ens.proof.words.broken'))) === '{обрыв', 'копия испорченной записи');
    await open();
    ok((await rows()).includes('Пупкин'), 'слова взяты из второго хранилища');
    ok(!errors.length, `ошибки страницы: ${errors.join('; ')}`);
  } catch (e) {
    ok(false, e.message.split('\n').slice(0, 6).join(' '));
  } finally {
    await context.close();
    server.kill();
  }
  console.log(`${app}: готово`);
}
await browser.close();
console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
