// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно закрывают сразу после первой правки (РЕД ОС 7, помощник подменён): правка не теряется —
// браузер переспрашивает, она уходит в папку восстановления, книга считается изменённой.
// Запуск: npm run engine, npx vite --port 5173 --host 127.0.0.1; node tests/dirty-close.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

/** Окно с подменённым помощником; calls — что ушло на диск, slow — задержка основного снимка. */
async function open(slow = 0) {
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
  const calls = [];
  await page.route('**/api/**', async (route) => {
    const cmd = new URL(route.request().url()).pathname.slice(5);
    if (cmd === 'recovery_snapshot' && slow) await new Promise((r) => setTimeout(r, slow));
    calls.push(cmd);
    const list = ['recovery_list', 'list_fonts', 'history_list'].includes(cmd);
    await route.fulfill({ contentType: 'application/json', body: list ? '[]' : cmd === 'recovery_root' ? '""' : 'null' });
  });
  await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
  await page.goto(`${process.env.ENS_URL ?? 'http://127.0.0.1:5173/'}?t=test`);
  await page.waitForFunction(() => window.__ens?.grid);
  await page.waitForTimeout(1500);
  calls.length = 0;
  return { page, calls };
}
/** Правка и закрытие в одном такте: опрос раз в секунду вклиниться не может. `true` — браузер переспросит. */
const editAndClose = (page, text, column = 1) => page.evaluate(([text, column]) => {
  window.__ens.model().setUserInput(0, 1, column, text);
  return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
}, [text, column]);
const closeAgain = (page) => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

{
  const { page, calls } = await open();
  ok(await closeAgain(page) === false, 'нетронутая книга закрывается без вопроса');
  ok(await editAndClose(page, 'важное'), 'закрытие сразу после первой правки не проходит молча');
  await page.waitForTimeout(500);
  ok(calls.includes('recovery_snapshot'), `правка записана в папку восстановления: ${calls.join(',')}`);
  ok((await page.title()).includes('*'), `в заголовке отметка изменений: ${await page.title()}`);
  calls.length = 0;
  ok(await editAndClose(page, 'ещё', 2), 'и после следующей правки');
  await page.waitForTimeout(500);
  ok(calls.includes('recovery_append'), `она дописана в журнал: ${calls.join(',')}`);
  const sent = await page.evaluate(async () => {
    let body;
    navigator.sendBeacon = (_url, data) => { body = data; return true; };
    const asked = !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    window.dispatchEvent(new Event('pagehide'));
    return { asked, ...JSON.parse(await body.text()) };
  });
  ok(!sent.asked && sent.clean === false && sent.ask === true, `после записи закрытие идёт, а помощник спросит «Сохранить?»: ${JSON.stringify(sent)}`);
}
{
  // Вторая правка, пока пишется первый снимок: он её не содержит, она идёт в журнал после него.
  const { page, calls } = await open(2500);
  await editAndClose(page, 'первая');
  await page.waitForTimeout(100);
  await editAndClose(page, 'вторая', 2);
  await page.waitForTimeout(3500);
  const snap = calls.indexOf('recovery_snapshot'), add = calls.indexOf('recovery_append');
  ok(snap >= 0 && add > snap, `правка во время снимка не потеряна: ${calls.join(',')}`);
}
await browser.close();
process.exit(fails ? 1 : 0);
