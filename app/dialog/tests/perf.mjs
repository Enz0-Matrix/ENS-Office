// SPDX-License-Identifier: AGPL-3.0-or-later
// Замер интерфейса на больших ящиках (выдуманные письма за годы): `node tests/perf.mjs [писем…]`. Не проверка, а цифры.
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const PORT = 5196;
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'pipe' });
await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); }));
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});

const sizes = process.argv.slice(2).map(Number);
for (const n of sizes.length ? sizes : [300, 1000, 5000, 20000]) {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/`);
  const out = await page.evaluate(async (n) => {
    const { buildConversations } = await import('/src/threads.ts');
    const words = 'договор поставки отчёт закупки смета акт сверки оплата счёт коллеги прошу проверить вложении срок пятницы совещание приказ заявка склад'.split(' ');
    let x = 1;
    const w = () => words[(x = (x * 48271) % 2147483647) % words.length];
    const text = () => Array.from({ length: 220 }, w).join(' ');
    const mails = Array.from({ length: n }, (_, i) => ({ id: `m${i}@x`, references: i % 4 ? [`m${i - (i % 4)}@x`] : [], inReplyTo: i % 4 ? `m${i - (i % 4)}@x` : null,
      from: { name: `Анна ${i % 200}`, addr: `a${i % 200}@x.test` }, to: [{ name: '', addr: 'me@ens.test' }], date: 1.6e12 + i * 600000,
      subject: `${w()} ${w()} ${Math.floor(i / 4)}`, text: text(), mine: false, unread: i % 7 === 0, uid: i + 1, folder: 'INBOX' }));
    const view = window.__dialog.view;
    const paint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    const time = async (run) => { const t = performance.now(); await run(); document.body.offsetHeight; await paint(); return Math.round(performance.now() - t); };
    let convs;
    const res = {};
    res.беседы = await time(() => { convs = buildConversations(mails); });
    res.список = await time(() => view.setConversations(convs, 'me@ens.test'));
    res.открыть = await time(() => view.open(convs[5]));
    res['новое письмо'] = await time(() => view.setConversations(buildConversations(mails), 'me@ens.test', null, true));
    const input = document.querySelector('.dlg-search');
    const type = async (q) => time(() => { input.value = q; input.dispatchEvent(new Event('input')); });
    res['поиск: первая буква'] = await type('д');
    res['поиск: слово'] = await type('договор');
    res['поиск: ничего'] = await type('zzzz');
    res['поиск: стереть'] = await type('');
    return res;
  }, n);
  console.log(`писем ${n}: ${Object.entries(out).map(([k, v]) => `${k} ${v} мс`).join(', ')}`);
  await page.close();
}
await browser.close();
server.kill();
