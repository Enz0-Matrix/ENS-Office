// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка каркаса ENS-Dialog в Chromium (Playwright): страница открывается, версия, заставка с ?splash=1,
// окно «задумчивость». ENS_CHROMIUM=путь — свой Chromium (например, 128 для РЕД ОС 7).
import { spawn, spawnSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const PORT = 5179;
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
  server.on('exit', () => rej(new Error('vite не запустился')));
  setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
});
// Системные confirm() и prompt() запрещены (в оболочке Tauri они не ждут ответа).
const bad = spawnSync('grep', ['-rnE', '(^|[^A-Za-z_.])(confirm|prompt)\\(', join(root, 'src'), '--include=*.ts', '--exclude=ask.ts'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l && !/confirmSend/.test(l));
if (bad.length) { console.log(`FAIL системные окна confirm/prompt: ${bad.join('; ')}`); process.exit(1); }
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
if (process.env.ENS_CHROMIUM) console.log(`Chromium ${browser.version()}`);
let failed = 0;
const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${m}`); if (!c) failed++; };
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const external = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (!['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol.startsWith('http')) external.push(r.url()); });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  ok((await page.textContent('#ver')) === JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, 'версия на странице совпадает с package.json');
  ok(errors.length === 0, `без ошибок страницы ${errors.join('; ')}`);
  // Беседы из писем (на тестовом наборе)
  const info = await page.evaluate(() => window.__dialog.convs.map((c) => ({ n: c.mails.length, bySubject: c.bySubject, subject: c.subject, parents: Object.fromEntries(c.parent) })));
  ok(info.length === 4, `4 беседы из тестового набора (получено ${info.length})`);
  const rep = info.find((c) => c.subject === 'Отчёт за ноябрь');
  ok(rep && rep.n === 5, 'в беседе «Отчёт» 5 писем: повтор по Message-ID убран, письмо без заголовков склеено по теме');
  ok(rep && rep.bySubject === true, 'беседа помечена: часть связана по теме');
  ok(rep && rep.parents['m1@ens.test'] === 'b1@example.test' && rep.parents['c1@example.test'] === 'a1@example.test', 'родители по In-Reply-To (ветка: два ответа на одно письмо)');
  ok(info.some((c) => c.subject === 'Fwd: Отчёт за ноябрь' && c.n === 1), '«Fwd:» не склеивается с исходной беседой');
  ok((await page.locator('.dlg-row').count()) === 4, 'в списке 4 строки бесед');
  ok((await page.locator('.dlg-msg.mine').count()) === 1, 'свои письма выделены (справа, «Вы»)');
  ok((await page.locator('.dlg-msg.mine .dlg-msg-head b').textContent()) === 'Вы', 'у своего письма подпись «Вы»');
  ok((await page.locator('.dlg-reply').count()) >= 3, 'у писем ветки есть «в ответ на»');
  ok((await page.locator('details.dlg-quote').count()) >= 1, 'цитаты свёрнуты, текст не потерян');
  // Отладка связей: заголовки письма и обезличенные заголовки беседы
  await page.locator('.dlg-row', { hasText: 'Отчёт' }).first().click();
  await page.locator('.dlg-hdrbtn').first().click();
  const ht = await page.inputValue('.dlg-hdrs textarea');
  ok(/Message-ID: </.test(ht) && /From: /.test(ht) && /Date: /.test(ht), 'окно «Заголовки»: Message-ID, From, Date');
  ok(!/Коллеги|Прошу сверить/.test(ht), 'в заголовках нет текста письма');
  await page.click('.dlg-hdrs [data-f=copy]');
  await page.waitForFunction(() => /Скопировано/.test(document.querySelector('.dlg-hdrs [data-f=copy]')?.textContent ?? ''), null, { timeout: 5000 });
  ok(true, 'кнопка «Копировать» отвечает');
  await page.click('.dlg-hdrs [data-f=close]');
  const anon = await page.evaluate(() => window.__dialog.anon(window.__dialog.convs.find((c) => c.subject === 'Отчёт за ноябрь'), { hideSubjects: true }));
  ok(!/example\.test|ens\.test|Анна|Борис|Вера|Соколова|Лебедев|Отчёт|Коллеги|Прошу сверить|Проверю строку/.test(anon), 'обезличивание: нет адресов, имён, тем и текстов писем');
  const idLines = anon.split('\n').filter((l) => l.startsWith('Message-ID: '));
  const irt = anon.split('\n').filter((l) => l.startsWith('In-Reply-To: '));
  ok(idLines.length === 5 && irt.length >= 3, `в беседе 5 писем, у ответов есть In-Reply-To (${idLines.length}, ${irt.length})`);
  ok(irt.every((l) => idLines.some((i) => i.replace('Message-ID: ', '') === l.replace('In-Reply-To: ', ''))), 'In-Reply-To указывает на существующий (обезличенный) Message-ID: связи сохранены');
  ok(/Родитель, найденный программой: письмо \d/.test(anon) && /часть связана по теме \(запасной путь\): да/.test(anon), 'указан родитель, найденный программой, и признак связи по теме');
  ok(/From: Лицо 1 <a1@x>/.test(anon) && /To: .*a\d+@x/.test(anon), 'адреса и имена заменены согласованно (Лицо N <aN@x>)');
  const shown = await page.evaluate(() => window.__dialog.anon(window.__dialog.convs.find((c) => c.subject === 'Отчёт за ноябрь'), { hideSubjects: false }));
  ok(/Subject: Отчёт за ноябрь/.test(shown), 'тему можно оставить (переключатель)');
  await page.locator('.dlg-dbg').click();
  ok(/Тема 1/.test(await page.inputValue('.dlg-hdrs textarea')), 'окно «Заголовки беседы…» показывает обезличенный текст, темы скрыты');
  await page.uncheck('.dlg-hdrs input[type=checkbox]');
  ok(/Subject: (Re: )?Отчёт/.test(await page.inputValue('.dlg-hdrs textarea')), 'переключатель «Скрыть темы» работает');
  await page.keyboard.press('Escape');
  // Безопасная отрисовка HTML
  await page.locator('.dlg-row', { hasText: 'Договор поставки' }).click();
  await page.locator('.dlg-asmail').first().click();
  await page.waitForSelector('.dlg-card:not([hidden])');
  const fr = await page.evaluate(() => { const f = document.querySelector('.dlg-frame'); return { sb: f.getAttribute('sandbox'), doc: f.srcdoc, info: document.querySelector('.dlg-card-info').textContent }; });
  ok(fr.sb === 'allow-same-origin', 'iframe письма без скриптов, форм и окон');
  ok(fr.doc.includes("default-src 'none'") && fr.doc.includes('img-src data:'), 'в документе письма CSP без сети');
  ok(!/<script|onclick|javascript:|tracker\.example/i.test(fr.doc), 'скрипт, обработчик, javascript-ссылка и внешняя картинка удалены');
  ok(/Заблокировано/.test(fr.info), `показан счётчик заблокированного (${fr.info})`);
  await page.waitForTimeout(500);
  ok((await page.title()) === 'ENS-Dialog', 'скрипт письма не выполнился (заголовок страницы не изменился)');
  ok(external.length === 0, `внешних запросов нет ${external.join(', ')}`);
  await page.keyboard.press('Escape');
  ok((await page.locator('.dlg-card:not([hidden])').count()) === 0, 'Esc закрывает карточку');
  // Карточки и док: показываются не больше трёх
  await page.evaluate(() => { const ms = window.__dialog.convs.flatMap((c) => c.mails).slice(0, 5); ms.forEach((m) => window.__dialog.view.openCard(m)); });
  ok((await page.locator('.dlg-card:not([hidden])').count()) === 3, 'из пяти открытых писем плавают три карточки');
  ok((await page.locator('.dlg-chip').count()) === 5, 'в доке пять чипов');
  await page.locator('.dlg-chip:not(.on)').first().click();
  ok((await page.locator('.dlg-card:not([hidden])').count()) === 3, 'чип разворачивает карточку (остаётся три)');
  // Без помощника почты нет: понятное сообщение вместо ошибки
  await page.click('#acc');
  ok(/только в установленной программе/.test(await page.textContent('#src')), 'в обычном браузере подключение к почте объясняет, что нужна программа');

  // Подключение к почте через помощника (ответы помощника подменены; при ENS_IMAP_TEST=1 идёт настоящий Dovecot через dialog-imap)
  const CLI = join(root, 'mail-core/target/debug/dialog-imap');
  const real = process.env.ENS_IMAP_TEST && existsSync(CLI);
  const mk = (id, name, addr, subj, date, extra = {}) => ({ id, inReplyTo: null, references: [], from: { name, addr }, to: [{ name: 'Вы', addr: 'me@ens.test' }], date, subject: subj, text: 'Текст ' + id, html: null, mine: false, unread: true, uid: 0, attachments: [], ...extra });
  const canned = {
    INBOX: { folders: [{ name: 'INBOX', path: 'INBOX', special: 'inbox', delim: '/', total: 2, unseen: 2 }, { name: 'Отправленные', path: 'Sent', special: 'sent', delim: '/', total: 1, unseen: 0 }, { name: 'Проекты/Договоры', path: 'Proj/Dog', special: null, delim: '/', total: 0, unseen: 0 }, { name: 'Trash', path: 'Trash', special: 'trash', delim: '/', total: 0, unseen: 0 }], mails: [mk('a1@x.test', 'Анна', 'anna@x.test', 'Отчёт', 1000, { uid: 7, attachments: [{ name: 'Акт сверки №5.bin', mime: 'application/octet-stream', size: 10240, index: 0 }] }), mk('b1@x.test', 'Борис', 'boris@x.test', 'Re: Отчёт', 2000, { inReplyTo: 'a1@x.test', references: ['a1@x.test'] })] },
    'Proj/Dog': { folders: [], mails: [] },
    Sent: { folders: [], mails: [mk('m1@ens.test', 'Вы', 'me@ens.test', 'Re: Отчёт', 3000, { mine: true, inReplyTo: 'b1@x.test', references: ['a1@x.test', 'b1@x.test'], unread: false })] },
  };
  let reqs = 0;
  const sends = [];
  let sendFails = false;
  const saves = [];
  let saveFails = false;
  const conn = await browser.newPage();
  await conn.route('**/api/mail_secret', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }));
  await conn.route('**/api/pick_save', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify('/tmp/ens-test/Акт сверки №5.bin') }));
  await conn.route('**/api/mail_save_attachment', (route) => {
    saves.push(JSON.parse(route.request().postData()));
    return saveFails ? route.fulfill({ status: 500, body: 'файл занят' }) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify('/tmp/ens-test/Акт сверки №5.bin') });
  });
  await conn.route('**/api/mail_send', (route) => {
    sends.push(JSON.parse(route.request().postData()));
    return sendFails ? route.fulfill({ status: 500, body: 'сервер отправки недоступен' }) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message_id: 'new@ens.test', copy: 'Отправленные', copy_error: null }) });
  });
  await conn.route('**/api/mail_fetch', async (route) => {
    reqs++;
    const body = JSON.parse(route.request().postData());
    if (body.account.pass === 'wrong') return route.fulfill({ status: 500, body: 'вход не выполнен: неверное имя или пароль' });
    if (real) {
      const r = spawnSync(CLI, { input: JSON.stringify({ ...body.account, folder: body.folder === 'Sent' ? 'Отправленные' : body.folder, limit: body.limit, days: body.days ?? undefined, status: body.status }) });
      return r.status === 0 ? route.fulfill({ status: 200, contentType: 'application/json', body: r.stdout.toString() }) : route.fulfill({ status: 500, body: r.stderr.toString() });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(canned[body.folder] ?? canned.INBOX) });
  });
  await conn.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await conn.click('.dlg-form [data-f="cancel"]');
  await conn.click('#acc');
  await conn.waitForSelector('.dlg-form');
  await conn.fill('[name=host]', real ? '127.0.0.1' : 'imap.example.test');
  await conn.selectOption('[name=security]', 'none');
  await conn.fill('[name=port]', real ? '10143' : '143');
  await conn.fill('[name=user]', 'me@ens.test');
  await conn.fill('[name=pass]', 'wrong');
  await conn.click('button[type=submit]');
  await conn.waitForSelector('.dlg-err:not([hidden])');
  ok(/вход не выполнен/.test(await conn.textContent('.dlg-err')), 'ошибка входа показана в окне, окно остаётся открытым');
  ok((await conn.locator('.dlg-form').count()) === 1, 'окно учётной записи не закрылось после ошибки');
  await conn.fill('[name=pass]', 'testpass');
  await conn.click('button[type=submit]');
  await conn.waitForSelector('.dlg-form', { state: 'detached', timeout: 15000 });
  const rows = await conn.locator('.dlg-row').count();
  ok(real ? rows >= 1 : rows === 1, `после подключения беседы построены из писем сервера (строк: ${rows})`);
  ok(/писем \d+ за 14 дн/.test(await conn.textContent('#src')), 'в заголовке указаны папка, число писем и период');
  await conn.locator('.dlg-row', { hasText: 'Отчёт' }).first().click();
  ok(!real || await conn.evaluate(() => window.__dialog.convs.every((c) => c.mails.every((m) => m.headers?.some((h) => h.name === 'Message-ID') && !m.headers.some((h) => h.name === 'Received')))), 'с настоящего сервера приходят служебные заголовки (Message-ID есть, Received нет)');
  ok((await conn.locator('.dlg-msg.mine').count()) >= 1, 'отправленное письмо из папки «Отправленные» в беседе, выделено как «Вы»');
  ok(!(await conn.content()).includes('testpass'), 'пароль не попал в страницу');
  if (!real) {
    // «В корзину»: только после подтверждения, с отменой.
    const moves = [];
    await conn.route('**/api/mail_move', (route) => { moves.push(JSON.parse(route.request().postData())); return route.fulfill({ status: 200, contentType: 'application/json', body: '99' }); });
    const msgs = () => conn.locator('.dlg-msg').count();
    const before = await msgs();
    // Как в оболочке Tauri: системный confirm() «соглашается» обещанием. Программа на него не полагается.
    await conn.evaluate(() => { window.confirm = async () => false; });
    await conn.locator('.dlg-do-trash').first().click();
    await conn.click('.dlg-ask button:not(.primary)');
    ok(moves.length === 0 && await msgs() === before, 'без подтверждения письмо не трогается');
    await conn.locator('.dlg-do-trash').first().click();
    await conn.click('.dlg-ask .primary');
    await conn.waitForSelector('.dlg-undo');
    ok(moves.length === 1 && moves[0].to === 'Trash' && moves[0].uid > 0 && await msgs() === before - 1, `письмо ушло в «Корзину» и пропало из беседы (${moves[0].from} → ${moves[0].to})`);
    await conn.click('.dlg-undo button');
    await conn.waitForFunction((n) => document.querySelectorAll('.dlg-msg').length === n, before);
    ok(moves.length === 2 && moves[1].from === 'Trash' && moves[1].uid === 99, '«Отменить» возвращает письмо обратно');
    await conn.evaluate(() => document.querySelectorAll('.dlg-toast').forEach((t) => t.remove()));
    // «Прочитано» и флажок: на сервер уходит только по кнопке, обратная кнопка возвращает.
    const flags = [];
    await conn.route('**/api/mail_flag', (route) => { flags.push(JSON.parse(route.request().postData())); return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }); });
    await conn.locator('.dlg-row', { hasText: 'Отчёт' }).first().click();
    ok(flags.length === 0, 'открытие беседы не ставит «прочитано»');
    const msg = conn.locator('.dlg-msg', { has: conn.locator('.dlg-do-read') }).first();
    const wasNew = (await msg.locator('.dlg-do-read').textContent()) === 'Прочитано';
    await msg.locator('.dlg-do-read').click();
    await conn.waitForFunction((t) => document.querySelector('.dlg-do-read').textContent === t, wasNew ? 'Не прочитано' : 'Прочитано');
    ok(flags.length === 1 && flags[0].flag === 'seen' && flags[0].on === wasNew && flags[0].uid > 0 && !!flags[0].messageId, `отметка «прочитано» ушла на сервер (${flags[0].folder}, on=${flags[0].on})`);
    await msg.locator('.dlg-do-read').click();
    await conn.waitForFunction((t) => document.querySelector('.dlg-do-read').textContent === t, wasNew ? 'Прочитано' : 'Не прочитано');
    ok(flags.length === 2 && flags[1].on === !wasNew, 'обратная кнопка возвращает отметку');
    await msg.locator('.dlg-do-flag').click();
    await conn.waitForSelector('.dlg-row .dlg-flag');
    ok(flags[2].flag === 'flagged' && flags[2].on === true && await msg.locator('.dlg-do-flag').textContent() === 'Снять флажок', 'флажок поставлен и виден в списке');
    await msg.locator('.dlg-do-flag').click();
    await conn.waitForSelector('.dlg-row .dlg-flag', { state: 'detached' });
    ok(flags[3].on === false, 'флажок снят');
    const news = await conn.evaluate(async () => {
      const { newsText } = await import('/src/notify.ts');
      const m = [{ from: 'Анна', subject: 'Смета' }, { from: 'Борис', subject: '' }];
      return [newsText(m, true), newsText(m, false)];
    });
    ok(news[0] === '2 новых письма\nБорис: (без темы)\nАнна: Смета' && news[1] === '2 новых письма', 'уведомление: отправитель и тема или только число');
  }
  if (!real) {
    const asked = [];
    await conn.route('**/api/mail_wait', (route) => {
      const q = JSON.parse(route.request().postData());
      asked.push(q);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ validity: 7, next: 10 + asked.length, mails: [{ from: 'Анна', subject: 'Смета' }] }) });
    });
    await conn.click('#prefs');
    await conn.selectOption('.dlg-settings [name="check"]', '1');
    await conn.click('.dlg-settings [type="submit"]');
    await conn.waitForSelector('.dlg-news');
    ok(asked[0].since === null && /1 новое письмо/.test(await conn.textContent('.dlg-news')), 'сообщение о новом письме с кнопкой «Показать»');
    // Следующая проверка идёт с номера из предыдущего ответа (период сжат до долей секунды).
    await conn.evaluate(async () => {
      const { watchMail } = await import('/src/notify.ts');
      watchMail({ host: 'imap.example.test', port: 993, security: 'tls', user: 'me@ens.test', pass: 'x', me: 'me@ens.test' }, 0.005, true, { show: () => {} });
    });
    for (let i = 0; i < 100 && asked.length < 3; i++) await conn.waitForTimeout(50);
    ok(asked.length >= 3 && asked[2].validity === 7 && asked[2].since === 12, `проверка продолжается с запомненного номера (${asked[2]?.since})`);
    // Сервер с IDLE: следующее ожидание начинается сразу, письмо само появляется в списке, карточка остаётся.
    await conn.evaluate(async () => { (await import('/src/notify.ts')).watchMail(null, 0, true, { show: () => {} }); });
    await conn.unroute('**/api/mail_wait');
    const waits = [];
    await conn.route('**/api/mail_wait', (route) => {
      const q = JSON.parse(route.request().postData());
      waits.push(q);
      if (waits.length > 2) return; // дальше «ждём»: ответа нет
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ validity: 7, next: 20 + waits.length, idle: true, mails: waits.length === 2 ? [{ from: 'Анна', subject: 'Смета' }] : [] }) });
    });
    await conn.locator('.dlg-asmail').first().click();
    const loads = reqs;
    await conn.locator('#prefs').dispatchEvent('click');
    await conn.click('.dlg-settings [type="submit"]');
    for (let i = 0; i < 100 && (waits.length < 3 || reqs === loads); i++) await conn.waitForTimeout(50);
    ok(waits.length === 3 && waits[1].since === 21 && waits[0].wait === 240, `с IDLE ожидание идёт без пауз на опрос (запросов: ${waits.length})`);
    ok(reqs === loads + 1 && await conn.locator('.dlg-card').count() === 1, 'новое письмо дочитано в список, открытая карточка не закрылась');
    await conn.locator('.dlg-card .dlg-x[aria-label="Закрыть"]').click();
    await conn.evaluate(async () => { (await import('/src/notify.ts')).watchMail(null, 0, true, { show: () => {} }); document.querySelectorAll('.dlg-toast').forEach((t) => t.remove()); });
  }
  const syncReqs = reqs;
  await conn.click('.dlg-sync-btn');
  ok(await conn.locator('.dlg-sync input:disabled:checked').count() === 2, '«Папки для бесед»: «Входящие» и «Отправленные» отмечены всегда');
  await conn.locator('.dlg-sync input:not(:disabled)').first().check();
  await conn.click('.dlg-sync button[type=submit]');
  await conn.waitForFunction(() => localStorage.getItem('ens-dialog.sync')?.includes('me@ens.test@'));
  for (let i = 0; i < 100 && reqs === syncReqs; i++) await conn.waitForTimeout(50);
  ok(reqs === syncReqs + 1, `отмеченная папка дочитана (запросов: ${reqs - syncReqs})`);
  const saved = await conn.evaluate(() => localStorage.getItem('ens-dialog.account'));
  ok(saved && !saved.includes('testpass') && !/"pass"/.test(saved), 'пароль не сохранён на диск (сохранены только сервер и имя)');
  // Вложения: список, размер, сохранение
  await conn.locator('.dlg-row', { hasText: real ? 'Акт сверки' : 'Отчёт' }).first().click();
  await conn.waitForSelector('.dlg-att');
  ok(/Акт сверки №5\.bin/.test(await conn.locator('.dlg-att-name').first().textContent()), 'вложение показано в письме (имя)');
  ok(/10 КБ/.test(await conn.locator('.dlg-att-size').first().textContent()), 'размер вложения в понятных единицах (10 КБ)');
  ok(await conn.locator('.dlg-att-open').count() === 0, 'для вложения неизвестного типа кнопки «Открыть» нет');
  await conn.locator('.dlg-att-save').first().click();
  await conn.waitForSelector('.dlg-toast');
  ok(/Сохранено: \/tmp\/ens-test\/Акт сверки №5\.bin/.test(await conn.textContent('.dlg-toast')), 'после сохранения показан путь файла');
  ok(saves.length === 1 && saves[0].index === 0 && saves[0].overwrite === true && saves[0].folder === 'INBOX' && saves[0].uid > 0 && !('pass' in {}) , `в помощника ушли папка, UID, номер вложения и путь (${JSON.stringify({ ...saves[0], account: undefined })})`);
  await conn.evaluate(() => document.querySelectorAll('.dlg-toast').forEach((t) => t.remove()));
  saveFails = true;
  await conn.locator('.dlg-att-save').first().click();
  await conn.waitForSelector('.dlg-toast.bad');
  ok(/Не удалось сохранить: файл занят/.test(await conn.textContent('.dlg-toast.bad')), 'ошибка сохранения показана понятным сообщением');
  await conn.locator('.dlg-asmail').first().click();
  ok((await conn.locator('.dlg-card .dlg-att').count()) >= 1, 'вложения видны и в карточке письма');
  await conn.keyboard.press('Escape');
  // Отправка: ответ, подтверждение, ошибка без потери текста, черновик
  ok(await conn.locator('#write').isVisible(), 'кнопка «Написать» появилась после подключения');
  await conn.locator('.dlg-row', { hasText: 'Отчёт' }).first().click();
  // Переслать: тема «Fwd:», вложение исходного письма остаётся за сервером; скрытая копия видна в подтверждении.
  await conn.locator('.dlg-msg', { has: conn.locator('.dlg-att') }).first().locator('.dlg-do-fwd').click();
  await conn.waitForSelector('.dlg-compose');
  ok(/^Fwd: /.test(await conn.inputValue('.dlg-compose [name=subject]')) && /Пересылаемое письмо/.test(await conn.inputValue('.dlg-compose [name=text]')), '«Переслать»: тема «Fwd:» и шапка исходного письма');
  ok(/Акт сверки/.test(await conn.textContent('.dlg-compose .dlg-atts')), '«Переслать»: вложение перенесено');
  await conn.fill('.dlg-compose [name=bcc]', 'boss@x.test');
  const sentBefore = sends.length;
  await conn.click('.dlg-compose button[type=submit]');
  await conn.waitForSelector('.dlg-confirm');
  ok(/boss@x\.test/.test(await conn.textContent('.dlg-confirm')), 'скрытая копия показана в подтверждении');
  await conn.click('.dlg-confirm [data-f="go"]');
  await conn.waitForSelector('.dlg-compose', { state: 'detached' });
  const fwd = sends[sentBefore].outgoing;
  ok(fwd.bcc[0] === 'boss@x.test' && fwd.to.length === 0 && fwd.forward.indexes.length === 1 && fwd.forward.uid > 0 && fwd.in_reply_to === null, `пересылка ушла с вложением и скрытой копией (${JSON.stringify(fwd.forward)})`);
  sends.length = sentBefore;
  await conn.evaluate(() => document.querySelectorAll('.dlg-toast').forEach((t) => t.remove()));
  const rall = await conn.evaluate(async () => {
    const { replyAllInit } = await import('/src/compose-ui.ts');
    const u = (a) => ({ name: '', addr: a });
    return replyAllInit({ id: 'x', references: [], from: u('a@x.test'), to: [u('me@ens.test'), u('b@x.test')], cc: [u('c@x.test'), u('A@x.test')], date: 0, subject: 'Тема', text: 't', mine: false }, 'me@ens.test', () => '');
  });
  ok(rall.to === "a@x.test, b@x.test" && rall.cc === "c@x.test", `«Ответить всем»: без себя и без повторов (${rall.to} | ${rall.cc})`);
  await conn.locator('.dlg-msg:not(.mine) .dlg-do-reply').first().click();
  await conn.waitForSelector('.dlg-compose');
  const toVal = await conn.inputValue('.dlg-compose [name=to]');
  ok(/@/.test(toVal), `ответ: адресат подставлен (${toVal})`);
  ok((await conn.inputValue('.dlg-compose [name=subject]')).startsWith('Re: '), 'ответ: тема с «Re:»');
  ok(/писал\(а\):\n> /.test(await conn.inputValue('.dlg-compose [name=text]')), 'ответ: цитата исходного письма');
  await conn.fill('.dlg-compose [name=text]', 'Спасибо, проверю.\n.строка с точкой');
  await conn.fill('.dlg-compose [name=to]', 'не адрес');
  await conn.click('.dlg-compose button[type=submit]');
  ok(/Неверный адрес/.test(await conn.textContent('.dlg-compose .dlg-err')) && sends.length === 0, 'неверный адрес не отправляется, окно подсказывает');
  await conn.fill('.dlg-compose [name=to]', toVal);
  await conn.click('.dlg-compose button[type=submit]');
  await conn.waitForSelector('.dlg-confirm');
  ok(sends.length === 0, 'до подтверждения ничего не отправлено');
  ok((await conn.textContent('.dlg-confirm')).includes(toVal), 'подтверждение показывает адресата');
  await conn.click('.dlg-confirm [data-f=back]');
  ok(sends.length === 0 && (await conn.locator('.dlg-compose').count()) === 1, '«Вернуться к письму» ничего не отправляет и сохраняет письмо');
  sendFails = true;
  await conn.click('.dlg-compose button[type=submit]');
  await conn.click('.dlg-confirm [data-f=go]');
  await conn.waitForSelector('.dlg-compose .dlg-err:not([hidden])');
  ok(/Письмо не отправлено: сервер отправки недоступен/.test(await conn.textContent('.dlg-compose .dlg-err')), 'ошибка отправки показана, окно осталось');
  ok((await conn.inputValue('.dlg-compose [name=text]')).startsWith('Спасибо'), 'текст письма не потерян после ошибки');
  const drafts = () => conn.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('ens-dialog.draft.')).map((k) => localStorage.getItem(k)));
  const dr = await drafts();
  ok(dr.length === 1 && dr[0].includes('Спасибо') && !dr[0].includes('testpass'), 'черновик сохранён на компьютере (без пароля)');
  await conn.click('.dlg-compose [data-f=close]');
  await conn.click('#write');
  ok(await conn.inputValue('.dlg-compose [name=text]') === '', '«Написать» открывает пустое письмо, прежний черновик не затирается');
  await conn.click('.dlg-compose [data-f=close]');
  ok((await drafts()).length === 1, 'пустое письмо черновиком не становится');
  await conn.locator('.dlg-msg:not(.mine) .dlg-do-reply').first().click();
  await conn.click('.dlg-compose [data-f=close]');
  ok((await drafts()).length === 1, 'открытый и закрытый без правок ответ черновика не создаёт');
  await conn.click('#write');
  await conn.fill('.dlg-compose [name=subject]', 'Второе письмо');
  // Как при закрытии программы: записывается сразу, без паузы в наборе.
  await conn.evaluate(() => dispatchEvent(new Event('pagehide')));
  ok((await drafts()).some((d) => d.includes('Второе письмо')), 'при закрытии программы черновик записывается сразу');
  await conn.click('.dlg-compose [data-f=close]');
  await conn.click('#drafts');
  ok(await conn.locator('.dlg-draft').count() === 2 && /Черновики \(2\)/.test(await conn.textContent('#drafts')), 'в «Черновиках» оба письма, на кнопке их число');
  await conn.locator('.dlg-draft', { hasText: 'Второе письмо' }).locator('button:has-text("Удалить")').click();
  ok(await conn.locator('.dlg-draft').count() === 1, 'черновик удаляется из списка');
  await conn.click('.dlg-draft-undo button');
  ok(await conn.locator('.dlg-draft').count() === 2, 'удаление черновика можно отменить');
  await conn.locator('.dlg-draft', { hasText: 'Второе письмо' }).locator('button:has-text("Удалить")').click();
  await conn.locator('.dlg-draft .dlg-task-open').click();
  ok((await conn.inputValue('.dlg-compose [name=text]')).startsWith('Спасибо') && await conn.textContent('.dlg-compose h2') === 'Ответ', 'черновик ответа продолжается как ответ');
  sendFails = false;
  await conn.evaluate(() => document.querySelectorAll('.dlg-toast').forEach((t) => t.remove()));
  await conn.click('.dlg-compose button[type=submit]');
  await conn.click('.dlg-confirm [data-f=go]');
  await conn.waitForSelector('.dlg-toast');
  ok(sends.length === 2 && /Письмо отправлено/.test(await conn.textContent('.dlg-toast')), 'после подтверждения письмо отправлено');
  const sent = sends[1].outgoing;
  ok(sent.to.length === 1 && sent.subject.startsWith('Re: ') && sent.text.startsWith('Спасибо') && sent.text.includes('\n.строка с точкой'), 'в помощника ушли адресат, тема, текст');
  ok(sends[1].saveCopy === true && !('pass' in sends[1].outgoing), 'копия в «Отправленные» по умолчанию включена');
  ok((await drafts()).length === 0 && await conn.locator('#drafts').isHidden(), 'после успешной отправки черновик стёрт');
  ok(!!sent.in_reply_to, 'ответ из черновика остаётся в переписке (In-Reply-To)');
  await conn.evaluate(() => { localStorage.setItem('ens-dialog.draft', JSON.stringify({ subject: 'Из прежней версии', text: 't' })); dispatchEvent(new Event('ens-drafts')); });
  ok(await conn.evaluate(() => localStorage.getItem('ens-dialog.draft')) === null && (await drafts()).some((d) => d.includes('Из прежней версии')), 'черновик прежней версии переносится в список');
  ok((await drafts()).length === 1, 'перенесённый черновик один, не размножается');
  await conn.click('#write');
  await conn.click('.dlg-compose [data-f=close]');
  await conn.click('#drafts');
  await conn.locator('.dlg-draft button:has-text("Удалить")').click();
  await conn.click('.dlg-drafts [data-f=close]');
  // Папки: список со счётчиками, переключение, письма других папок в беседе помечены
  ok((await conn.locator('.dlg-folder').count()) >= 2, 'слева список папок ящика');
  const ftxt = await conn.locator('#folders').textContent();
  ok(/Входящие/.test(ftxt) && /Отправленные/.test(ftxt), 'у стандартных папок русские названия по роли');
  ok((await conn.locator('.dlg-folder', { hasText: 'Входящие' }).locator('.dlg-unread').count()) === 1, 'у «Входящих» показан счётчик непрочитанных');
  const before = reqs;
  await conn.locator('.dlg-folder', { hasText: 'Отправленные' }).click();
  await conn.waitForSelector('.dlg-folder.on:has-text("Отправленные")');
  ok((await conn.locator('.dlg-row').count()) >= 1, 'в «Отправленных» есть беседа');
  await conn.locator('.dlg-row').first().click();
  ok((await conn.locator('.dlg-ftag', { hasText: 'Входящие' }).count()) >= 1, 'в беседе письма из «Входящих» помечены папкой');
  ok(reqs === before, 'папка «Отправленные» уже была загружена: повторного запроса нет');
  await conn.locator('.dlg-folder', { hasText: 'Входящие' }).click();
  await conn.locator('.dlg-row', { hasText: 'Отчёт' }).first().click();
  ok((await conn.locator('.dlg-ftag', { hasText: 'Отправленные' }).count()) >= 1, 'во «Входящих» письмо из «Отправленных» помечено папкой');
  if (!real) {
    const nested = conn.locator('.dlg-folder', { hasText: 'Договоры' });
    ok((await nested.evaluate((e) => parseInt(getComputedStyle(e).paddingLeft))) > 12, 'вложенная папка сдвинута, показано имя без родителя');
    await nested.click();
    await conn.waitForSelector('.dlg-folder.on:has-text("Договоры")');
    ok((await conn.locator('.dlg-none').count()) === 1 && (await conn.locator('.dlg-row').count()) === 0, 'пустая папка: «Писем нет»');
    await conn.locator('.dlg-folder', { hasText: 'Входящие' }).click();
  }
  const r0 = reqs;
  await conn.click('#refresh');
  await conn.waitForTimeout(500);
  ok(reqs > r0, 'кнопка «Обновить» запрашивает письма и счётчики');
  await conn.click('#demo');
  ok((await conn.locator('.dlg-att-save').count()) === 0, 'в тестовом наборе кнопки сохранения нет (нет связи с сервером)');
  ok((await conn.locator('.dlg-row').count()) === 4, '«Тестовый набор» возвращает тестовые письма');
  ok(reqs >= 3, `запросы к помощнику шли (${reqs})`);
  await conn.close();
  // Логотип: грузы-значки на дорогах буквы E; при «уменьшить движение» всё статично
  const full = await browser.newPage();
  await full.goto(`http://127.0.0.1:${PORT}/?splash=1`);
  await full.waitForSelector('.ens-splash .ens-logo[data-motion="full"]');
  const lg = await full.evaluate(() => ({ n: document.querySelectorAll('.ens-splash .ens-dlg-p').length, anim: getComputedStyle(document.querySelector('.ens-splash .ens-dlg-p.p1')).animationName }));
  ok(lg.n === 5 && lg.anim !== 'none', `в заставке 5 грузов (письмо, документ, сообщение, картинка, звук) и они движутся (${lg.n}, ${lg.anim})`);
  await full.close();
  const calm = await browser.newContext({ reducedMotion: 'reduce' });
  const cp = await calm.newPage();
  await cp.goto(`http://127.0.0.1:${PORT}/?splash=1`);
  await cp.waitForSelector('.ens-splash .ens-logo');
  const st = await cp.evaluate(() => [...document.querySelectorAll('.ens-splash .ens-dlg-p')].map((e) => getComputedStyle(e).animationName + '|' + getComputedStyle(e).offsetDistance));
  ok(st.length === 5 && st.every((x) => x.startsWith('none|') && !x.endsWith('|0%')), `«уменьшить движение»: грузы без анимации стоят на своих местах (${st.join(' ')})`);
  await calm.close();
  await page.click('#think');
  await page.waitForSelector('.ens-busy .ens-logo', { timeout: 3000 });
  ok(true, 'окно «задумчивость» с логотипом открывается');
  await page.click('.ens-busy [data-f="cancel"]');
  await page.waitForSelector('.ens-busy', { state: 'detached', timeout: 3000 });
  ok(true, 'окно «задумчивость» закрывается по «Отмена»');
  // Пароль в ключнице: только по галочке, подставляется при следующем открытии, снятая галочка забывает.
  const vault = new Map();
  const ops = [];
  // Самый первый запуск: окно ящика, тестовые письма только по явному выбору.
  const first = await browser.newPage();
  await first.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await first.waitForSelector('.dlg-form');
  ok(/Добавьте свой почтовый ящик/.test(await first.textContent('.dlg-form h2')) && await first.locator('.dlg-row').count() === 0, 'первый запуск: окно добавления ящика, тестовых писем нет');
  await first.click('.dlg-form [data-f="cancel"]');
  ok(await first.locator('.dlg-row').count() === 0 && await first.locator('#demo').isVisible(), '«Отмена» оставляет пустое окно, тестовый набор доступен кнопкой');
  await first.click('#demo');
  ok(await first.locator('.dlg-row').count() === 4, 'тестовые письма по явному выбору');
  await first.reload();
  await first.click('.dlg-form [data-f="sample"]');
  ok(await first.locator('.dlg-row').count() === 4, '«Посмотреть тестовые письма» из окна первого запуска');
  await first.close();
  const kp = await browser.newPage();
  await kp.route('**/api/mail_fetch', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ folders: [], mails: [] }) }));
  await kp.route('**/api/mail_secret', (route) => {
    const { account, op } = JSON.parse(route.request().postData());
    const key = `${account.user}@${account.host}:${account.port}`;
    ops.push(op);
    if (op === 'set') vault.set(key, account.pass); else if (op === 'delete') vault.delete(key);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(op === 'get' ? vault.get(key) ?? null : null) });
  });
  await kp.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await kp.click('.dlg-form [data-f="cancel"]');
  const login = async (remember) => {
    await kp.click('#acc');
    await kp.fill('[name=host]', 'imap.example.test');
    await kp.fill('[name=user]', 'me@ens.test');
    if (!(await kp.inputValue('[name=pass]'))) await kp.fill('[name=pass]', 'testpass');
    if (remember !== null) await kp.setChecked('[name=remember]', remember);
    await kp.click('.dlg-form button[type=submit]');
    await kp.waitForSelector('.dlg-form', { state: 'detached' });
  };
  await kp.click('#acc');
  ok(await kp.isChecked('[name=remember]'), 'у нового ящика «Запомнить пароль» отмечено');
  await kp.click('.dlg-form [data-f="cancel"]');
  await login(false);
  ok(vault.size === 0 && !ops.includes('set'), 'без галочки пароль в ключницу не пишется');
  // Перезапуск без сохранённого пароля: не тестовые письма, а окно с заполненными полями.
  await kp.reload();
  await kp.waitForSelector('.dlg-form');
  ok(await kp.inputValue('[name=host]') === 'imap.example.test' && await kp.inputValue('[name=user]') === 'me@ens.test' && await kp.inputValue('[name=pass]') === '', 'после перезапуска ящик на месте, спрашивается только пароль');
  ok(await kp.locator('.dlg-row').count() === 0 && !/Тестовые/.test(await kp.textContent('#src')), 'тестовые письма вместо своего ящика не показываются');
  await kp.click('.dlg-form [data-f="cancel"]');
  await login(true);
  await kp.reload();
  await kp.waitForFunction(() => /писем/.test(document.getElementById('src').textContent));
  ok(/me@ens\.test/.test(await kp.textContent('#src')) && await kp.locator('.dlg-form').count() === 0 && await kp.locator('#write').isVisible(), 'с сохранённым паролем ящик подключается сам');
  await kp.click('#acc');
  await kp.waitForFunction(() => document.querySelector('[name=pass]').value === 'testpass');
  ok(await kp.isChecked('[name=remember]'), 'сохранённый пароль подставлен из ключницы, галочка стоит');
  ok(!(await kp.evaluate(() => JSON.stringify(localStorage))).includes('testpass'), 'в localStorage пароля нет');
  await kp.click('.dlg-form [data-f="cancel"]');
  await login(false);
  ok(vault.size === 0, 'снятая галочка удаляет пароль из ключницы');
  // Несколько ящиков: список, переключение с паролем из ключницы, «Забыть».
  await login(true);
  await kp.click('#acc');
  await kp.selectOption('[name=pick]', '');
  ok(await kp.inputValue('[name=host]') === '' && await kp.inputValue('[name=pass]') === '', '«Новый ящик…» очищает поля');
  await kp.fill('[name=host]', 'imap.second.test');
  await kp.fill('[name=user]', 'two@ens.test');
  await kp.fill('[name=pass]', 'second');
  await kp.setChecked('[name=remember]', true);
  await kp.click('.dlg-form button[type=submit]');
  await kp.waitForSelector('.dlg-form', { state: 'detached' });
  ok(vault.size === 2, 'пароли двух ящиков лежат в ключнице раздельно');
  await kp.click('#acc');
  await kp.selectOption('[name=pick]', 'me@ens.test@imap.example.test:993');
  await kp.waitForFunction(() => document.querySelector('[name=pass]').value === 'testpass');
  ok(await kp.inputValue('[name=host]') === 'imap.example.test', 'выбор ящика из списка подставляет сервер и пароль');
  await kp.click('.dlg-form [data-f="forget"]');
  await kp.click('.dlg-ask button:not(.primary)');
  ok(vault.size === 2, '«Забыть» без подтверждения ничего не удаляет');
  await kp.click('.dlg-form [data-f="forget"]');
  await kp.click('.dlg-ask .primary');
  await kp.waitForFunction(() => document.querySelector('[name=user]').value === 'two@ens.test');
  ok(vault.size === 1 && await kp.locator('[name=pick] option').count() === 2, '«Забыть» убирает ящик и его пароль');
  await kp.click('.dlg-form [data-f="cancel"]');
  await kp.close();
  const tp = await browser.newPage();
  await tp.goto(`http://127.0.0.1:${PORT}/`);
  await tp.click('.dlg-row[data-id="a1@example.test"]');
  await tp.click('.dlg-treebtn');
  const tree = await tp.evaluate(() => ({ n: document.querySelectorAll('.dlg-node').length, nested: document.querySelectorAll('.dlg-tree ul ul .dlg-node').length, guess: document.querySelector('.dlg-node[data-id="x9@example.test"]')?.textContent ?? '' }));
  ok(tree.n === 5 && tree.nested >= 2, `«Связи»: все письма беседы, есть ветвление (${tree.n}, вложенных ${tree.nested})`);
  ok(tree.guess.includes('вероятно, ответ на письмо'), 'письмо без заголовков связи помечено «вероятно»');
  await tp.click('.dlg-node[data-id="b1@example.test"]');
  ok(await tp.locator('.dlg-tree').count() === 0 && await tp.locator('.dlg-msg[data-id="b1@example.test"]').isVisible(), 'щелчок по узлу возвращает к письму в переписке');
  // Выдуманные случаи настоящей почты: Exchange без References (Thread-Index), «AW:», «[EXTERNAL] RE:», кольцо из ссылок.
  const cases = await tp.evaluate(async () => {
    const { buildConversations } = await import('/src/threads.ts');
    const u = (n) => ({ name: n, addr: `${n}@x.test` });
    const m = (id, from, to, min, subject, extra = {}) => ({ id, from: u(from), to: [u(to)], date: min * 60000, subject, text: id, references: [], mine: false, ...extra });
    const ti = (...tail) => [{ name: 'Thread-Index', value: btoa(String.fromCharCode(...Array(22).fill(1), ...tail)) }];
    const one = (list) => buildConversations(list).map((c) => ({ n: c.mails.length, p: Object.fromEntries(c.parent), g: [...c.guessed] }));
    return {
      exchange: one([m('e1', 'a', 'b', 1, 'План', { headers: ti() }), m('e2', 'b', 'a', 2, 'Тема изменена', { headers: ti(1, 2, 3, 4, 5) }), m('e3', 'a', 'b', 3, 'Ещё', { headers: ti(1, 2, 3, 4, 5, 6, 7, 8, 9, 10) })]),
      prefix: one([m('p1', 'a', 'b', 1, 'Смета'), m('p2', 'b', 'a', 2, 'AW: Смета'), m('p3', 'a', 'b', 3, '[EXTERNAL] RE: Смета')]),
      cycle: one([m('c1', 'a', 'b', 1, 'Кольцо', { inReplyTo: 'c2' }), m('c2', 'b', 'a', 2, 'Re: Кольцо', { inReplyTo: 'c1' })]),
    };
  });
  const [ex] = cases.exchange, [pr] = cases.prefix, [cy] = cases.cycle;
  ok(cases.exchange.length === 1 && ex.p.e2 === 'e1' && ex.p.e3 === 'e2' && ex.g.length === 0, `Exchange без References: связи по Thread-Index (${JSON.stringify(ex.p)})`);
  ok(cases.prefix.length === 1 && pr.p.p2 === 'p1' && pr.p.p3 === 'p2' && pr.g.length === 2, `«AW:» и «[EXTERNAL] RE:» без заголовков: одна беседа (${JSON.stringify(pr.p)})`);
  ok(cy.n === 2 && Object.keys(cy.p).length === 1, 'кольцо из ссылок разрывается');
  await tp.close();
  const pp = await browser.newPage();
  await pp.goto(`http://127.0.0.1:${PORT}/`);
  // Печать: настоящее окно печати не открываем, перехватываем вызов в рамке.
  await pp.evaluate(() => {
    window.__printed = [];
    new MutationObserver((list) => list.forEach((r) => r.addedNodes.forEach((f) => {
      if (f.classList?.contains('dlg-print')) f.addEventListener('load', () => window.__printed.push(f.contentDocument.body.innerText), { once: true, capture: true });
    }))).observe(document.body, { childList: true });
  });
  await pp.locator('.dlg-do-print').first().click();
  await pp.waitForFunction(() => window.__printed.length === 1);
  const text = await pp.evaluate(() => window.__printed[0]);
  ok(/От: /.test(text) && /Кому: /.test(text) && /Дата: /.test(text) && /Тема: /.test(text), 'печать: шапка письма (от кого, кому, дата, тема)');
  ok(await pp.locator('.dlg-print').getAttribute('sandbox') === 'allow-same-origin allow-modals', 'печать: скрипты письма не выполняются');
  await pp.keyboard.press('Control+p');
  await pp.waitForFunction(() => window.__printed.length === 2);
  ok(await pp.locator('.dlg-print').count() === 1, 'Ctrl+P печатает письмо, рамка одна');
  const evil = await pp.evaluate(async () => {
    const { printDoc } = await import('/src/print.ts');
    const d = printDoc({ id: 'x', references: [], from: { name: '<img src=x>', addr: 'a@x.test' }, to: [], date: 0, subject: 's', text: '', html: '<style>header,div{display:none}</style><script>alert(1)</script><p>тело</p>', mine: false });
    return { script: /<script|<img/.test(d), keep: /display:block!important/.test(d) };
  });
  ok(!evil.script && evil.keep, 'печать: разметка из письма не исполняется и не прячет шапку');
  await pp.click('#file');
  await pp.click('[data-go="print"]');
  ok(await pp.locator('.bs-body .bs-wide').count() >= 1, '«Файл → Печать»: список писем беседы');
  await pp.close();
  // CardDAV: только чтение; пароль уходит помощнику и в ключницу, но не на диск.
  const dv = await browser.newPage();
  const davAsked = [], davVault = new Map();
  await dv.route('**/api/carddav_fetch', (route) => {
    davAsked.push(JSON.parse(route.request().postData()));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ name: 'Рабочие', vcards: ['BEGIN:VCARD\r\nFN:Глеб Серверный\r\nEMAIL:gleb@dav.test\r\nEND:VCARD\r\n'] }]) });
  });
  await dv.route('**/api/mail_secret', (route) => {
    const { account, op } = JSON.parse(route.request().postData());
    const key = `${account.user}@${account.host}:${account.port}`;
    if (op === 'set') davVault.set(key, account.pass); else if (op === 'delete') davVault.delete(key);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(op === 'get' ? davVault.get(key) ?? null : null) });
  });
  await dv.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await dv.click('.dlg-form [data-f="cancel"]');
  await dv.click('#book');
  await dv.click('.dlg-book button:has-text("CardDAV")');
  await dv.fill('.dlg-dav [name=url]', 'https://dav.example.test/');
  await dv.fill('.dlg-dav [name=user]', 'me');
  await dv.fill('.dlg-dav [name=pass]', 'davsecret');
  await dv.check('.dlg-dav [name=remember]');
  await dv.click('.dlg-dav [type=submit]');
  await dv.waitForSelector('.dlg-remote');
  ok(davAsked.length === 1 && davVault.get('me@carddav:dav.example.test:443') === 'davsecret', 'CardDAV: контакты загружены, пароль в ключнице');
  ok(!(await dv.evaluate(() => JSON.stringify(localStorage))).includes('davsecret'), 'CardDAV: пароля в хранилище программы нет');
  await dv.click('.dlg-remote');
  ok(await dv.locator('.dlg-book-card [name=name]').evaluate((e) => e.readOnly) && await dv.locator('.dlg-book-actions button:has-text("Сохранить")').count() === 0, 'контакт с сервера только для чтения');
  await dv.click('.dlg-book-actions button:has-text("Копировать в свои")');
  ok(await dv.evaluate(() => JSON.parse(localStorage.getItem('ens-dialog.contacts')).length) === 1, 'копия в свои контакты по кнопке');
  await dv.click('.dlg-book button:has-text("CardDAV")');
  await dv.waitForFunction(() => document.querySelector('.dlg-dav [name=pass]').value === 'davsecret');
  await dv.fill('.dlg-dav [name=url]', 'https://other.example.test/');
  await dv.locator('.dlg-dav [name=url]').blur();
  ok(await dv.inputValue('.dlg-dav [name=pass]') === '', 'сохранённый пароль не подставляется другому адресу');
  await dv.click('.dlg-dav [data-f=drop]');
  await dv.click('.dlg-ask .primary');
  await dv.waitForSelector('.dlg-dav', { state: 'detached' });
  ok(davVault.size === 0 && await dv.locator('.dlg-remote').count() === 0 && await dv.evaluate(() => JSON.parse(localStorage.getItem('ens-dialog.contacts')).length) === 1, '«Отключить»: книга и пароль забыты, свои контакты на месте');
  await dv.close();
  // Окно как у программы: без браузерного меню и второй шапки.
  const aw = await browser.newPage();
  await aw.goto(`http://127.0.0.1:${PORT}/?t=test`);
  // Первый запуск установленной программы пуст: для меню письма берём тестовые.
  await aw.click('.dlg-form [data-f="sample"]');
  const fire = (sel) => aw.evaluate((s) => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }); document.querySelector(s).dispatchEvent(e); return e.defaultPrevented; }, sel);
  ok(await fire('body') && await fire('#chat') && await fire('.ribbon'), 'браузерное меню по правой кнопке не появляется');
  await fire('.dlg-msg');
  ok(/Как письмо/.test(await aw.locator('.context-menu').textContent()), 'у письма своё меню с действиями');
  await aw.keyboard.press('Escape');
  await aw.locator('.dlg-asmail').first().click();
  await aw.waitForTimeout(300);
  ok(await aw.evaluate(() => { const d = document.querySelector('.dlg-frame').contentDocument; const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); d.body.dispatchEvent(e); return e.defaultPrevented; }), 'и внутри письма-карточки тоже');
  ok(await aw.locator('header.titlebar').isHidden() && await aw.locator('.tabs #src').isVisible(), 'окно РЕД ОС: одна верхняя строка, состояние в строке вкладок');
  ok(await aw.locator('.tabs .ens-report-button').isVisible(), 'кнопка «Что-то не так» доступна в строке вкладок');
  ok(await aw.evaluate(() => { const e = new KeyboardEvent('keydown', { code: 'F5', key: 'F5', bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; }), 'F5 не перезагружает программу');
  await aw.close();
  // Большой ящик: список рисуется частями, поиск находит и то, что ещё не нарисовано.
  const big = await browser.newPage();
  await big.goto(`http://127.0.0.1:${PORT}/`);
  await big.evaluate(async () => {
    const { buildConversations } = await import('/src/threads.ts');
    const mails = Array.from({ length: 1000 }, (_, i) => ({ id: `b${i}@x`, references: [], from: { name: `Автор ${i}`, addr: `a${i}@x.test` }, to: [], date: 1.7e12 - i * 60000, subject: `Тема ${i}`, text: i === 990 ? 'редкое слово ёлка' : 'обычное', mine: false }));
    window.__dialog.view.setConversations(buildConversations(mails), 'me@ens.test');
  });
  const bigRows = () => big.locator('.dlg-row').count();
  ok(await bigRows() === 200, `в большом списке сразу 200 строк из 1000 (${await bigRows()})`);
  await big.evaluate(() => { const l = document.getElementById('list'); l.scrollTop = l.scrollHeight; });
  await big.waitForFunction(() => document.querySelectorAll('.dlg-row').length === 400);
  ok(true, 'при прокрутке добавляются следующие');
  await big.fill('.dlg-search', 'ЕЛКА');
  ok(await bigRows() === 1 && /Тема 990/.test(await big.textContent('.dlg-row')), 'поиск находит письмо из ещё не нарисованной части');
  await big.fill('.dlg-search', '');
  ok(await bigRows() === 200, 'после очистки поиска список снова с начала');
  await big.close();
  const sp = await browser.newPage();
  await sp.goto(`http://127.0.0.1:${PORT}/`);
  await sp.click('#prefs');
  await sp.selectOption('.dlg-settings [name="days"]', '30');
  await sp.selectOption('.dlg-settings [name="zoom"]', '115');
  await sp.click('.dlg-settings [data-f="close"]');
  ok(await sp.evaluate(() => localStorage.getItem('ens-dialog.prefs')) === null, 'настройки: «Отмена» ничего не меняет');
  await sp.click('#prefs');
  await sp.selectOption('.dlg-settings [name="days"]', '30');
  await sp.selectOption('.dlg-settings [name="zoom"]', '115');
  await sp.click('.dlg-settings [type="submit"]');
  await sp.reload();
  await sp.click('#prefs');
  const kept = await sp.evaluate(() => [document.querySelector('.dlg-settings [name="days"]').value, getComputedStyle(document.getElementById('chat')).zoom]);
  ok(kept[0] === '30' && kept[1] === '1.15', `настройки сохраняются после перезагрузки (${kept.join(', ')})`);
  await sp.close();
  // Чат: кнопка только при установленном модуле; вход, комнаты, сообщения (модуль подменён).
  const noChat = await browser.newPage();
  await noChat.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await noChat.click('.dlg-form [data-f="cancel"]');
  await noChat.click('.dlg-form [data-f="cancel"]').catch(() => {});
  const installs = [];
  let has = false;
  await noChat.unroute('**/api/chat_installed').catch(() => {});
  await noChat.route('**/api/chat_installed', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(has) }));
  await noChat.route('**/api/chat_info', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ installed: has, own: has }) }));
  await noChat.route('**/api/pick_open', (route) => route.fulfill({ contentType: 'application/json', body: '"/tmp/ens-dialog-chat_0.0.2_linux.tar.gz"' }));
  await noChat.route('**/api/chat_install', (route) => { installs.push(JSON.parse(route.request().postData())); has = true; return route.fulfill({ contentType: 'application/json', body: 'null' }); });
  await noChat.route('**/api/chat_call', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, result: { signedIn: false } }) }));
  await noChat.click('#chat-open');
  await noChat.waitForSelector('.dlg-chatmod');
  ok(installs.length === 0, 'без модуля кнопка «Чат» открывает установку, сама ничего не ставит');
  await noChat.click('.dlg-chatmod [data-f="file"]');
  await noChat.click('.dlg-ask button:not(.primary)');
  ok(installs.length === 0, 'без подтверждения модуль не ставится');
  await noChat.click('.dlg-chatmod [data-f="file"]');
  await noChat.click('.dlg-ask .primary');
  await noChat.waitForSelector('.dlg-chat-login');
  ok(installs.length === 1 && /linux\.tar\.gz$/.test(installs[0].path), 'модуль ставится из выбранного файла, сразу открывается чат');
  await noChat.close();
  // Вход в чат через браузер (SSO): программа не замирает, ждёт ответ и даёт отменить.
  const ss = await browser.newPage();
  const sso = [];
  await ss.route('**/api/chat_installed', (route) => route.fulfill({ contentType: 'application/json', body: 'true' }));
  await ss.route('**/api/chat_call', (route) => {
    const { request: r } = JSON.parse(route.request().postData());
    sso.push(r);
    const waits = sso.filter((x) => x.cmd === 'sso_wait').length;
    const result = { status: { signedIn: false }, sso_start: { url: 'https://chat.example.test/sso' }, sso_wait: waits < 2 ? { pending: true } : { remembered: true }, rooms: [] }[r.cmd] ?? null;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
  });
  await ss.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await ss.click('.dlg-form [data-f="cancel"]');
  await ss.click('#chat-open');
  await ss.fill('.dlg-chat-login [name=user]', '@ivan:example.test');
  await ss.click('[data-f="sso"]');
  await ss.waitForSelector('.dlg-chat-sso');
  ok(await ss.inputValue('[name=ssourl]') === 'https://chat.example.test/sso', 'SSO: адрес страницы входа показан, если браузер не открылся сам');
  await ss.waitForSelector('.dlg-chat-main', { timeout: 10000 });
  ok(sso.find((x) => x.cmd === 'sso_start').user === '@ivan:example.test' && sso.filter((x) => x.cmd === 'sso_wait').length === 2, 'SSO: программа дождалась входа в браузере');
  await ss.close();
  // Личная беседа, прочтение, выход, уведомление при закрытом окне чата.
  const tk = await browser.newPage();
  const asked = [];
  let rooms = [{ id: '!r', name: 'Отдел', unread: 0, invited: false, direct: false }];
  await tk.route('**/api/chat_installed', (route) => route.fulfill({ contentType: 'application/json', body: 'true' }));
  await tk.route('**/api/chat_call', (route) => {
    const { request: r } = JSON.parse(route.request().postData());
    asked.push(r);
    if (r.cmd === 'direct') rooms = [...rooms, { id: '!d', name: 'Анна', unread: 0, invited: false, direct: true }];
    if (r.cmd === 'leave') rooms = rooms.filter((x) => x.id !== r.room);
    const result = { status: { signedIn: true }, rooms, direct: '!d', history: [{ id: '$1', sender: '@anna:t', name: 'Анна', mine: false, ts: 0, text: 'привет', kind: 'text' }] }[r.cmd] ?? null;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
  });
  await tk.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await tk.click('.dlg-form [data-f="cancel"]');
  await tk.click('#chat-open');
  await tk.fill('.dlg-direct input', 'anna');
  await tk.click('.dlg-direct button');
  await tk.waitForSelector('.dlg-talk-head:not([hidden])');
  await tk.waitForFunction(() => document.querySelector('.dlg-talk-feed')?.textContent.includes('привет'));
  ok(asked.some((x) => x.cmd === 'direct' && x.user === 'anna') && await tk.locator('.dlg-talk-head [data-f="invite"]').isHidden(), 'личная беседа открывается по имени, в неё не приглашают');
  await tk.waitForTimeout(300);
  ok(asked.some((x) => x.cmd === 'read' && x.room === '!d' && x.event === '$1'), 'открытая беседа отмечается прочитанной');
  await tk.click('.dlg-talk-head [data-f="leave"]');
  await tk.click('.dlg-ask button:not(.primary)');
  ok(!asked.some((x) => x.cmd === 'leave'), 'без подтверждения из беседы не выходим');
  await tk.click('.dlg-chatwin [data-f="close"]');
  rooms = rooms.map((x) => (x.id === '!r' ? { ...x, unread: 2 } : x));
  await tk.evaluate(async () => {
    const { watchChat } = await import('/src/chat-watch.ts');
    window.__chat = [];
    watchChat({ badge: (n) => window.__chat.push(n), notify: (t) => window.__chat.push(t), preview: () => true }, 200);
  });
  await tk.waitForFunction(() => window.__chat.length > 0);
  rooms = rooms.map((x) => (x.id === '!r' ? { ...x, unread: 3 } : x));
  await tk.waitForFunction(() => window.__chat.includes('Новое в чате: Отдел'), null, { timeout: 5000 });
  ok(true, 'при закрытом окне чата приходит уведомление, о старом не напоминают');
  await tk.close();
  // Ключ восстановления: совет над перепиской, создание с показом один раз, ввод, подтверждение картинками.
  const kk = await browser.newPage();
  const kkCalls = [];
  let keys = { recovery: 'off', verified: true };
  let kkPolls = 0;
  await kk.route('**/api/chat_installed', (route) => route.fulfill({ contentType: 'application/json', body: 'true' }));
  await kk.route('**/api/chat_call', (route) => {
    const { request: r } = JSON.parse(route.request().postData());
    kkCalls.push(r);
    if (r.cmd === 'key_create') keys = { recovery: 'ok', verified: true };
    if (r.cmd === 'key_recover' || (r.cmd === 'verify_poll' && ++kkPolls > 1)) keys = { recovery: 'ok', verified: true };
    const result = { status: { signedIn: true }, keys, rooms: [], key_create: { key: 'EsTc AAAA BBBB' }, verify_poll: kkPolls > 1 ? { state: 'done' } : { state: 'emoji', emoji: [{ symbol: '🐶', name: 'Dog' }] } }[r.cmd] ?? null;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
  });
  await kk.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await kk.click('.dlg-form [data-f="cancel"]');
  await kk.click('#chat-open');
  await kk.waitForSelector('.dlg-chat-advice:not([hidden])');
  ok(/ключ восстановления/.test(await kk.textContent('.dlg-chat-advice')), 'без ключа восстановления окно чата об этом говорит');
  await kk.click('.dlg-chatwin [data-f="keys"]');
  await kk.click('.dlg-keys [data-f="create"]');
  await kk.click('.dlg-ask .primary');
  await kk.waitForFunction(() => document.querySelector('.dlg-keys [name=newkey]').value === 'EsTc AAAA BBBB');
  ok(!(await kk.evaluate(() => JSON.stringify(localStorage))).includes('EsTc'), 'ключ восстановления показан и нигде не сохранён');
  await kk.click('.dlg-keys [data-f="close"]');
  keys = { recovery: 'needed', verified: false };
  await kk.click('.dlg-chatwin [data-f="keys"]');
  await kk.click('.dlg-keys [data-f="verify"]');
  await kk.waitForSelector('.dlg-keys-emoji li');
  ok(/🐶/.test(await kk.textContent('.dlg-keys-emoji')), 'подтверждение: показаны картинки для сравнения');
  await kk.click('.dlg-keys [data-f="match"]');
  await kk.waitForFunction(() => /Всё в порядке/.test(document.querySelector('.dlg-keys-state').textContent), null, { timeout: 8000 });
  ok(kkCalls.some((x) => x.cmd === 'verify_confirm'), 'после «Совпадают» компьютер подтверждён');
  await kk.close();
  // Регистрация: по умолчанию предлагается; закрытая объясняется; открытая спрашивает код.
  const rg = await browser.newPage();
  const rgCalls = [];
  let rgOpen = false;
  await rg.route('**/api/chat_installed', (route) => route.fulfill({ contentType: 'application/json', body: 'true' }));
  await rg.route('**/api/chat_call', (route) => {
    const { request: r } = JSON.parse(route.request().postData());
    rgCalls.push(r);
    const result = { status: { signedIn: false }, signup_info: rgOpen ? { open: true, reason: '', token: true, terms: [] } : { open: false, reason: 'На этом сервере регистрация закрыта: учётную запись заводит администратор.', token: false, terms: [] }, register: { remembered: true }, rooms: [], keys: { recovery: 'ok', verified: true } }[r.cmd] ?? null;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
  });
  await rg.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await rg.click('.dlg-form [data-f="cancel"]');
  await rg.click('#chat-open');
  await rg.fill('.dlg-chat-login [name=url]', 'example.test');
  await rg.click('[data-f="signup"]');
  await rg.waitForSelector('.dlg-chatwin .dlg-err:not([hidden])');
  ok(/регистрация закрыта/.test(await rg.textContent('.dlg-chatwin .dlg-err')) && await rg.locator('.dlg-chat-signup').isHidden(), 'закрытая регистрация объясняется по-русски');
  rgOpen = true;
  await rg.click('[data-f="signup"]');
  await rg.waitForSelector('.dlg-chat-signup:not([hidden])');
  await rg.fill('.dlg-chat-login [name=user]', 'ivan.petrov');
  await rg.fill('.dlg-chat-login [name=password]', 'Parol-12345');
  await rg.fill('.dlg-chat-login [name=password2]', 'другой');
  await rg.fill('.dlg-chat-login [name=token]', 'kod');
  await rg.click('[data-f="register"]');
  await rg.waitForSelector('.dlg-chatwin .dlg-err:not([hidden])');
  ok(!rgCalls.some((x) => x.cmd === 'register'), 'с несовпадающими паролями регистрация не уходит');
  await rg.fill('.dlg-chat-login [name=password2]', 'Parol-12345');
  await rg.press('.dlg-chat-login [name=password2]', 'Enter');
  await rg.waitForSelector('.dlg-chat-main:not([hidden])');
  ok(rgCalls.some((x) => x.cmd === 'register' && x.user === 'ivan.petrov' && x.token === 'kod') && !rgCalls.some((x) => x.cmd === 'login'), 'регистрация с кодом приглашения сразу открывает чат');
  await rg.close();
  const cp2 = await browser.newPage();
  const said = [];
  const savedFiles = [];
  let signed = false;
  await cp2.route('**/api/chat_installed', (route) => route.fulfill({ contentType: 'application/json', body: 'true' }));
  await cp2.route('**/api/chat_call', (route) => {
    const { request: r } = JSON.parse(route.request().postData());
    if (r.cmd === 'login') signed = true;
    if (r.cmd === 'send') said.push(r.text);
    if (r.cmd === 'savefile') savedFiles.push(r);
    const result = { status: { signedIn: signed }, login: { remembered: true }, rooms: [{ id: '!a', name: 'Отдел кадров', unread: 0, invited: false }], history: [{ id: '$f', sender: '@anna:ens.test', mine: false, ts: 0, text: '../Акт.pdf', kind: 'file', size: 2048 }, ...said.map((t, i) => ({ id: `$${i}`, sender: '@proba:ens.test', mine: true, ts: 0, text: t, kind: 'text' }))], send: '$x' }[r.cmd] ?? null;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
  });
  await cp2.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await cp2.click('.dlg-form [data-f="cancel"]');
  await cp2.click('#chat-open');
  await cp2.fill('.dlg-chat-login [name=url]', 'http://chat.test');
  await cp2.fill('.dlg-chat-login [name=user]', 'proba');
  await cp2.fill('.dlg-chat-login [name=password]', 'testpass');
  await cp2.click('.dlg-chat-login [type=submit]');
  await cp2.click('.dlg-rooms .dlg-folder');
  await cp2.fill('.dlg-say [name=text]', '<b>Привет</b>');
  await cp2.click('.dlg-say button.primary');
  await cp2.waitForSelector('.dlg-talk-feed .dlg-msg.mine');
  await cp2.route('**/api/pick_save', (route) => { const b = JSON.parse(route.request().postData()); savedFiles.push(b); return route.fulfill({ contentType: 'application/json', body: JSON.stringify('/tmp/ens-test/Акт.pdf') }); });
  await cp2.click('.dlg-chat-save');
  await cp2.waitForFunction(() => document.querySelector('.dlg-chat-save')?.textContent === 'Сохранено');
  ok(savedFiles.at(-1).event === '$f' && savedFiles.at(-1).path === '/tmp/ens-test/Акт.pdf' && !JSON.stringify(savedFiles[0]).includes('../'), `файл из чата сохраняется в выбранное место, путь из имени отброшен (${JSON.stringify(savedFiles[0])})`);
  ok(await cp2.textContent('.dlg-talk-feed .mine .dlg-body') === '<b>Привет</b>', 'сообщение отправлено и показано как текст, без разметки');
  ok(!(await cp2.content()).includes('testpass') && !(await cp2.evaluate(() => JSON.stringify(localStorage))).includes('testpass'), 'пароль чата нигде не остаётся');
  await cp2.close();
  const sr = await browser.newPage();
  await sr.goto(`http://127.0.0.1:${PORT}/`);
  const visible = () => sr.locator('.dlg-row:visible').count();
  const all = await visible();
  await sr.fill('.dlg-search', 'расхождение СТРОКЕ');
  ok(await visible() === 1, `поиск по тексту писем оставляет подходящие беседы (${await visible()} из ${all})`);
  await sr.fill('.dlg-search', 'ромашка скидки');
  ok(await visible() === 1, 'поиск по участнику и теме вместе');
  await sr.fill('.dlg-search', 'нет-такого-слова');
  ok(await visible() === 0 && await sr.locator('.dlg-nofind').isVisible(), 'если ничего не найдено, об этом сказано');
  await sr.press('.dlg-search', 'Escape');
  ok(await visible() === all, 'Esc очищает поиск');
  await sr.close();
  // Темы и помощник.
  const th = await browser.newPage();
  await th.goto(`http://127.0.0.1:${PORT}/`);
  const accent = () => th.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  ok(await accent() === '#a82d5f', 'классическая тема: малиновый акцент Dialog');
  await th.click('#prefs');
  await th.check('.dlg-settings [name=helper]');
  await th.click('.dlg-settings [type=submit]');
  await th.waitForSelector('.bolt');
  ok(true, 'помощник «У. Болт» включается в настройках');
  await th.click('#prefs');
  await th.click('.dlg-settings button:has-text("Тема оформления")');
  await th.locator('.dlg-themes .theme-row').nth(1).click();
  const picked = await th.evaluate(() => document.documentElement.dataset.theme ?? '');
  ok(picked !== '' && await accent() !== '#a82d5f', `тема меняет оформление (${picked})`);
  await th.reload();
  ok(await th.evaluate(() => document.documentElement.dataset.theme) === picked && await th.locator('.bolt').count() === 1, 'тема и помощник сохраняются после перезагрузки');
  const slips = await th.evaluate(async () => {
    const { mailSlip } = await import('/src/bolt-dialog.ts');
    const d = { subject: 'Акт', text: 'Акт во вложении', to: ['a@x.test'], files: 0, reply: false };
    return [mailSlip(d), mailSlip({ ...d, files: 1 }), mailSlip({ ...d, text: '> во вложении' }), mailSlip({ ...d, text: 'Привет', subject: '' })];
  });
  ok(/вложение/.test(slips[0]) && slips[1] === null && slips[2] === null && /Темы нет/.test(slips[3]), 'помощник замечает забытое вложение и пустую тему, цитаты не считает');
  await th.close();
  // Просмотрщик: PDF рисуется, из ZIP сохраняется только имя файла, без пути из архива.
  const { zipSync } = createRequire(join(root, 'x.js'))('fflate');
  const pdfText = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R>>endobj\n4 0 obj<</Length 24>>stream\n0 0 1 rg 10 10 80 40 re f\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
  const zip = Buffer.from(zipSync({ '../../папка/Смета.pdf': Buffer.from(pdfText), 'readme.txt': Buffer.from('hi') })).toString('base64');
  const vw = await browser.newPage();
  const vwErrors = [];
  vw.on('pageerror', (e) => vwErrors.push(String(e)));
  await vw.goto(`http://127.0.0.1:${PORT}/`);
  await vw.evaluate(async (b64) => {
    const { openViewer } = await import('/src/viewer-ui.ts');
    window.__saved = [];
    openViewer('Документы.zip', Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { save: async (name, data) => { window.__saved.push([name, data.length]); return true; } });
  }, zip);
  ok(await vw.locator('.dlg-zip-row').count() === 2, 'ZIP: список файлов архива');
  await vw.locator('.dlg-zip-row', { hasText: 'readme.txt' }).locator('.dlg-zip-save').click();
  await vw.locator('.dlg-zip-row', { hasText: 'Смета.pdf' }).locator('.dlg-zip-save').click();
  const got = await vw.evaluate(() => window.__saved);
  ok(got[0][0] === 'readme.txt' && got[0][1] === 2 && got[1][0] === 'Смета.pdf', `из архива сохраняется файл без пути (${JSON.stringify(got)})`);
  await vw.click('.dlg-zip-open');
  await vw.waitForSelector('canvas.dlg-page', { timeout: 15000 });
  await vw.waitForFunction(() => { const c = document.querySelector('canvas.dlg-page'); const d = c.getContext('2d').getImageData(c.width * 0.25, c.height * 0.7, 1, 1).data; return d[2] > 200 && d[0] < 50; }, null, { timeout: 15000 });
  ok(true, 'PDF из архива открывается и рисуется');
  const pdfWin = vw.locator('.dlg-viewer').last();
  ok(await pdfWin.locator('.dlg-notes button:has-text("Сохранить с пометками")').isDisabled(), 'без пометок сохранять нечего');
  await pdfWin.locator('.dlg-tool', { hasText: 'Выделить' }).click();
  const box = await pdfWin.locator('.dlg-layer').boundingBox();
  await vw.mouse.move(box.x + 20, box.y + 10); await vw.mouse.down(); await vw.mouse.move(box.x + 120, box.y + 40); await vw.mouse.up();
  await pdfWin.locator('.dlg-tool', { hasText: 'Надпись' }).click();
  await vw.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
  await vw.fill('.dlg-ask textarea', 'Проверено: всё верно');
  await vw.click('.dlg-ask .primary');
  await pdfWin.locator('header button', { hasText: 'Закрыть' }).click();
  await vw.click('.dlg-ask button:not(.primary)');
  ok(await vw.locator('.dlg-viewer').count() === 2, 'с несохранёнными пометками окно само не закрывается');
  await pdfWin.locator('.dlg-notes button', { hasText: 'Сохранить с пометками' }).click();
  await vw.waitForFunction(() => window.__saved.length === 3);
  const marked = (await vw.evaluate(() => window.__saved))[2];
  ok(marked[0] === 'Смета (с пометками).pdf' && marked[1] > 1000, `сохраняется новый PDF с пометками (${marked[0]}, ${marked[1]} байт)`);
  const cp866 = await vw.evaluate(async () => (await import('/src/viewer-ui.ts')).zipName(String.fromCharCode(0x80, 0xaa, 0xe2)));
  ok(cp866 === 'Акт', `имена из архивов Windows (CP866) читаются (${cp866})`);
  ok(vwErrors.length === 0, `просмотрщик без ошибок страницы (${vwErrors.join('; ')})`);
  await vw.close();
  // Контакты: добавление из письма, подсказка адреса, импорт vCard из Outlook, удаление с отменой.
  const bk = await browser.newPage();
  await bk.goto(`http://127.0.0.1:${PORT}/`);
  await bk.click('.dlg-row[data-id="a1@example.test"]');
  await bk.locator('.dlg-do-contact').first().click();
  ok(await bk.inputValue('.dlg-book-card [name=emails]') === 'anna@example.test', '«В контакты» подставляет имя и адрес отправителя');
  await bk.click('.dlg-book-card button.primary');
  const qp = 'BEGIN:VCARD\r\nVERSION:2.1\r\nFN;CHARSET=windows-1251;ENCODING=QUOTED-PRINTABLE:=CF=E5=F2=F0=\r\n=EE=E2\r\nEMAIL;PREF;INTERNET:petrov@x.test\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Анна\r\nEMAIL:anna@example.test\r\nTEL:+7 900\r\nEND:VCARD\r\n';
  await bk.setInputFiles('.dlg-book input[type=file]', { name: 'book.vcf', mimeType: 'text/vcard', buffer: Buffer.from(qp) });
  await bk.waitForFunction(() => /Импорт/.test(document.querySelector('.dlg-book .dlg-hint').textContent));
  const stat = await bk.textContent('.dlg-book .dlg-hint');
  ok(/добавлено 1, дополнено 1/.test(stat) && /Петров/.test(await bk.textContent('.dlg-book-list')), `импорт vCard из Outlook: русское имя читается, совпавший адрес дополняется (${stat})`);
  await bk.locator('.dlg-book-list button', { hasText: 'Петров' }).click();
  await bk.locator('.dlg-book-actions button', { hasText: 'Удалить' }).click();
  await bk.click('.dlg-ask .primary');
  ok(!/Петров/.test(await bk.textContent('.dlg-book-list')), 'контакт удаляется');
  await bk.locator('.dlg-book .dlg-hint button').click();
  ok(/Петров/.test(await bk.textContent('.dlg-book-list')), 'удаление можно отменить');
  const vc = await bk.evaluate(async () => {
    const { parseVcard, toVcard, suggest } = await import('/src/contacts.ts');
    const c = [{ id: '1', name: 'Иван; «Ко»', emails: ['i@x.test'], phones: ['1'], org: 'ООО, Ромашка', note: 'две\nстроки' }];
    const back = parseVcard(toVcard(c))[0];
    return { same: back.name === c[0].name && back.org === c[0].org && back.note === c[0].note, hint: suggest('петр', []).map((a) => a.addr) };
  });
  ok(vc.same && vc.hint[0] === 'petrov@x.test', `vCard читается обратно без потерь, подсказка по имени (${vc.hint})`);
  await bk.close();
  // Копия писем: пополняется при загрузке, открывается без сети, по ней идёт поиск.
  const kc = await browser.newPage();
  await kc.route('**/api/mail_secret', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }));
  const calls = [];
  let online = true;
  const msg = (id, subject) => ({ id, references: [], from: { name: 'Анна', addr: 'a@x.test' }, to: [{ name: '', addr: 'me@ens.test' }], date: 1000, subject, text: subject, mine: false, uid: 1, folder: 'INBOX' });
  const boxFolders = [{ name: 'INBOX', path: 'INBOX', special: 'inbox', delim: '/', total: 1, unseen: 0 }];
  await kc.route('**/api/mail_fetch', (route) => (online ? route.fulfill({ contentType: 'application/json', body: JSON.stringify({ folders: boxFolders, mails: [msg('n@x', 'Свежее письмо')] }) }) : route.fulfill({ status: 500, body: 'нет соединения с imap.example.test:993: отказ' })));
  await kc.route('**/api/mail_cache', (route) => {
    const r = JSON.parse(route.request().postData());
    calls.push(r);
    const body = r.op === 'load' ? { folders: boxFolders, mails: [msg('o@x', 'Письмо из копии')] } : r.op === 'search' ? [msg('s@x', 'Старый договор')] : null;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await kc.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await kc.click('.dlg-form [data-f="cancel"]');
  const enter = async () => {
    await kc.click('#acc');
    await kc.fill('[name=host]', 'imap.example.test');
    await kc.fill('[name=user]', 'me@ens.test');
    await kc.fill('[name=pass]', 'testpass');
    await kc.click('.dlg-form button[type=submit]');
    await kc.waitForSelector('.dlg-form', { state: 'detached' });
  };
  await enter();
  const put = calls.find((c) => c.op === 'put');
  ok(put && put.account === 'me@ens.test@imap.example.test:993' && put.args.mails.length === 1 && put.args.since > 0 && !JSON.stringify(calls).includes('testpass'), 'загруженные письма пополняют копию, пароля в ней нет');
  await kc.fill('.dlg-search', 'договор');
  await kc.click('.dlg-deep');
  await kc.waitForFunction(() => /Найдено в сохранённых/.test(document.getElementById('src').textContent));
  ok(await kc.locator('.dlg-row:visible').count() === 1 && /договор/i.test(await kc.textContent('.dlg-row:visible')), 'поиск по всей копии показывает найденное');
  await kc.press('.dlg-search', 'Escape');
  ok(/Свежее/.test(await kc.textContent('.dlg-row')), 'Esc возвращает обычный список');
  online = false;
  await enter();
  ok(/Письмо из копии/.test(await kc.textContent('.dlg-row')) && await kc.locator('#write').isHidden(), 'без сети открывается копия, писать нельзя');
  await kc.close();
  // Двойной щелчок по .eml: письмо открывается, вложение сохраняется.
  const em = await browser.newPage();
  const writes = [];
  await em.route('**/api/eml_read', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'e@x.test', references: [], from: { name: 'Анна', addr: 'a@x.test' }, to: [{ name: '', addr: 'me@ens.test' }], cc: [], date: 0, subject: 'Письмо из файла', text: 'Здравствуйте из файла', mine: false, uid: 0, attachments: [{ name: 'a.pdf', mime: 'application/pdf', size: 3, index: 0 }] }) }));
  await em.route('**/api/eml_attachment', (route) => route.fulfill({ contentType: 'application/json', body: '"UERG"' }));
  await em.route('**/api/pick_save', (route) => route.fulfill({ contentType: 'application/json', body: '"/tmp/ens-test/a.pdf"' }));
  await em.route('**/api/file_write', (route) => { writes.push(JSON.parse(route.request().postData())); return route.fulfill({ contentType: 'application/json', body: '"/tmp/ens-test/a.pdf"' }); });
  await em.goto(`http://127.0.0.1:${PORT}/?t=test&open=%2Ftmp%2Fletter.eml`);
  await em.waitForSelector('.dlg-msg');
  ok(/Здравствуйте из файла/.test(await em.textContent('.dlg-msg')) && /letter\.eml/.test(await em.textContent('#src')), 'файл .eml открывается письмом');
  await em.click('.dlg-att-save');
  await em.waitForSelector('.dlg-toast');
  ok(writes.length === 1 && writes[0].data === 'UERG', 'вложение из .eml сохраняется');
  await em.close();
  // Архив: импорт mbox, просмотр, вложение из архива, удаление с подтверждением.
  const ar = await browser.newPage();
  const acalls = [];
  const writes2 = [];
  const old = { id: 'mbox-1', references: [], from: { name: 'Пётр', addr: 'p@x.test' }, to: [], date: 1000, subject: 'Старое письмо', text: 'из Thunderbird', mine: false, uid: 1, folder: 'Inbox', attachments: [{ name: 'a.pdf', mime: 'application/pdf', size: 3, index: 0 }] };
  await ar.route('**/api/pick_open', (route) => route.fulfill({ contentType: 'application/json', body: '"/tmp/profile/Inbox"' }));
  await ar.route('**/api/mail_import', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ imported: 1, skipped: 2, folders: ['Inbox'] }) }));
  await ar.route('**/api/mail_cache', (route) => {
    const r = JSON.parse(route.request().postData());
    acalls.push(r);
    const body = r.op === 'load' ? { folders: [{ name: 'Inbox', path: 'Inbox', special: null, delim: '/', total: null, unseen: null }], mails: r.args.folder ? [old] : [] } : r.op === 'attachment' ? 'UERG' : null;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await ar.route('**/api/pick_save', (route) => route.fulfill({ contentType: 'application/json', body: '"/tmp/ens-test/a.pdf"' }));
  await ar.route('**/api/file_write', (route) => { writes2.push(JSON.parse(route.request().postData())); return route.fulfill({ contentType: 'application/json', body: '"/tmp/ens-test/a.pdf"' }); });
  await ar.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await ar.click('.dlg-form [data-f="cancel"]');
  await ar.click('#archive');
  await ar.click('.dlg-arch [data-f="mbox"]');
  await ar.waitForSelector('.dlg-toast');
  ok(/Импортировано писем: 1, пропущено: 2/.test(await ar.textContent('.dlg-toast')) && /Старое письмо/.test(await ar.textContent('.dlg-row')) && await ar.locator('#write').isHidden(), 'импорт открывает архив: письма видны, писать из архива нельзя');
  await ar.click('.dlg-att-save');
  await ar.waitForFunction(() => /Сохранено/.test(document.body.textContent));
  const att = acalls.find((c) => c.op === 'attachment');
  ok(att.account === 'import@local:0' && att.args.id === 'mbox-1' && writes2[0].data === 'UERG', 'вложение берётся из архива');
  await ar.click('#archive');
  await ar.click('.dlg-arch [data-f="drop"]');
  await ar.click('.dlg-ask button:not(.primary)');
  ok(!acalls.some((c) => c.op === 'forget'), 'архив без подтверждения не удаляется');
  await ar.close();
  // Меню «Файл», как в остальных редакторах: разделы, сведения, сохранение письма.
  const fm = await browser.newPage();
  await fm.route('**/api/mail_secret', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }));
  const raws = [];
  const saved3 = [];
  await fm.route('**/api/mail_fetch', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ folders: [{ name: 'INBOX', path: 'INBOX', special: 'inbox', delim: '/' }], mails: [{ id: 'z@x', references: [], from: { name: 'Анна', addr: 'a@x.test' }, to: [], date: 1000, subject: 'Акт: №1', text: 't', mine: false, uid: 5 }] }) }));
  await fm.route('**/api/mail_cache', (route) => route.fulfill({ contentType: 'application/json', body: 'null' }));
  await fm.route('**/api/mail_raw', (route) => { raws.push(JSON.parse(route.request().postData())); return route.fulfill({ contentType: 'application/json', body: '"UERG"' }); });
  await fm.route('**/api/pick_save', (route) => { saved3.push(JSON.parse(route.request().postData())); return route.fulfill({ contentType: 'application/json', body: '"/tmp/ens-test/a.eml"' }); });
  const sentMail = [];
  await fm.route('**/api/mail_send', (route) => { sentMail.push(JSON.parse(route.request().postData()).outgoing); return route.fulfill({ contentType: 'application/json', body: '{"message_id":"x@ens","copy":null,"copy_error":null}' }); });
  await fm.route('**/api/file_write', (route) => route.fulfill({ contentType: 'application/json', body: '"/tmp/ens-test/a.eml"' }));
  await fm.goto(`http://127.0.0.1:${PORT}/?t=test`);
  await fm.click('.dlg-form [data-f="cancel"]');
  await fm.click('#file');
  ok(await fm.locator('.backstage .bs-logo').isVisible() && /ENS-Dialog/.test(await fm.textContent('.bs-about')) && /не подключён/.test(await fm.textContent('.bs-body')), 'меню «Файл»: логотип, о программе, сведения');
  ok(await fm.evaluate(async () => { const l = document.querySelector('link[rel=icon]'); const r = await fetch(l.href); return l.type === 'image/png' && r.ok && r.headers.get('content-type') === 'image/png'; }), 'значок окна: PNG (для панели задач РЕД ОС)');
  await fm.keyboard.press('Escape');
  ok(await fm.locator('.backstage').isHidden(), 'Esc закрывает меню «Файл»');
  await fm.click('#file');
  await fm.click('.backstage [data-go="accounts"]');
  await fm.fill('[name=host]', 'imap.example.test');
  await fm.fill('[name=user]', 'me@ens.test');
  await fm.fill('[name=pass]', 'testpass');
  await fm.click('.dlg-form button[type=submit]');
  await fm.waitForSelector('.dlg-form', { state: 'detached' });
  await fm.click('.dlg-row');
  await fm.click('#file');
  await fm.click('.backstage [data-go="save"]');
  await fm.click('.backstage .bs-body .bs-wide');
  await fm.waitForSelector('.dlg-toast');
  ok(raws[0].uid === 5 && raws[0].folder === 'INBOX' && /Сохранено/.test(await fm.textContent('.dlg-toast')) && !/[:№]1\.eml.*:/.test(JSON.stringify(saved3)), `письмо сохраняется файлом .eml (${saved3[0]?.name})`);
  await fm.click('#file');
  await fm.click('.backstage [data-go="options"]');
  await fm.check('.backstage .bs-row input');
  await fm.waitForSelector('.bolt');
  ok(true, 'помощник включается из меню «Файл»');
  // Подпись: шаблон, сохранение, письмо уходит с текстом и HTML.
  await fm.keyboard.press('Escape');
  await fm.click('#sign');
  await fm.click('.dlg-sig [data-template="bar"]');
  await fm.click('.dlg-sig [data-f="save"]');
  await fm.click('#write');
  ok(await fm.locator('.dlg-sig-preview table').isVisible() && await fm.isChecked('.dlg-compose [name=sig]'), 'подпись из шаблона видна в окне письма');
  await fm.fill('.dlg-compose [name=to]', 'a@ens.test');
  await fm.fill('.dlg-compose [name=subject]', 'Подпись');
  await fm.fill('.dlg-compose textarea', 'Добрый день');
  await fm.click('.dlg-compose button[type=submit]');
  await fm.click('.dlg-confirm [data-f="go"]');
  await fm.waitForSelector('.dlg-compose', { state: 'detached' });
  ok(/^Добрый день\n\n-- \nИмя Фамилия/.test(sentMail.at(-1).text) && /<table/.test(sentMail.at(-1).html), 'в письме есть подпись текстом и оформленная');
  // Дела: из письма, список «Сегодня», журнал.
  const journal = new Map();
  await fm.route('**/api/mail_tasks', (route) => { for (const c of JSON.parse(route.request().postData()).add) if (!journal.has(c.uid)) journal.set(c.uid, c); return route.fulfill({ contentType: 'application/json', body: JSON.stringify([...journal.values()]) }); });
  await fm.locator('.dlg-totask').first().click();
  await fm.click('.dlg-tasks-body .dlg-btn.primary');
  await fm.fill('.dlg-task-form [name=title]', 'Ответить по отчёту');
  await fm.fill('.dlg-task-form [name=due]', '2020-01-01');
  await fm.click('.dlg-task-form button[type=submit]');
  await fm.waitForSelector('.dlg-task');
  ok(/Просрочено: 1/.test(await fm.textContent('.dlg-tasks-body')) && /Ответить по отчёту/.test(await fm.textContent('.dlg-task')), 'дело из письма попадает в «Просрочено»');
  ok([...journal.values()].some((c) => c.field === 'mails' && c.value.length === 1), 'в деле есть ссылка на письмо');
  await fm.click('.dlg-task-open');
  await fm.selectOption('.dlg-task-form [name=status]', 'Сделано');
  await fm.click('.dlg-task-form button[type=submit]');
  await fm.waitForSelector('.dlg-tasks-body .dlg-hint');
  ok([...journal.values()].filter((c) => c.field === 'status').length === 1 && [...journal.values()].filter((c) => c.field === 'title').length === 1, 'сделанное уходит из «Сегодня», в журнал пишутся только изменения');
  await fm.click('.dlg-tasks [data-view=all]');
  await fm.click('.dlg-task-open');
  await fm.click('.dlg-task-mail');
  ok(await fm.locator('.dlg-tasks').count() === 0, 'из дела открывается беседа с письмом');
  // Календарь и напоминания.
  await fm.click('#calendar');
  await fm.waitForSelector('.dlg-cal-day');
  ok(await fm.locator('.dlg-cal-month .dlg-cal-day').count() === 42 && await fm.locator('.dlg-cal-day.today').count() === 1, 'месяц: шесть недель, сегодня отмечено');
  await fm.click('.dlg-cal-day.today .dlg-cal-num');
  await fm.fill('.dlg-task-form [name=title]', 'Позвонить Вере');
  await fm.fill('.dlg-task-form [name=remind]', '2020-01-01T09:00');
  await fm.click('.dlg-task-form button[type=submit]');
  await fm.waitForSelector('.dlg-cal-day.today .dlg-cal-task');
  await fm.click('.dlg-tasks [data-view=week]');
  ok(await fm.locator('.dlg-cal-week .dlg-cal-day').count() === 7 && /Позвонить Вере/.test(await fm.textContent('.dlg-cal-day.today')), 'неделя: дело в сегодняшнем дне');
  // Доска и свои статусы.
  await fm.click('.dlg-tasks [data-view=board]');
  ok(await fm.locator('.dlg-col').count() === 4 && await fm.locator('.dlg-col[data-status="Новое"] .dlg-cardtask').count() === 1, 'доска: колонки по статусам');
  await fm.dragAndDrop('.dlg-col[data-status="Новое"] .dlg-cardtask', '.dlg-col[data-status="В работе"]');
  await fm.waitForSelector('.dlg-col[data-status="В работе"] .dlg-cardtask');
  ok([...journal.values()].some((c) => c.field === 'status' && c.value === 'В работе'), 'карточка перетаскивается, статус пишется в журнал');
  await fm.click('[data-f=statuses]');
  ok(await fm.locator('.dlg-status-row button:has-text("Убрать"):disabled').count() === 4, 'обычные статусы убрать нельзя');
  await fm.click('[data-f=status-add]');
  await fm.locator('.dlg-status-row input').last().fill('На согласовании');
  await fm.locator('.dlg-status-row input').nth(1).fill('Делаю');
  await fm.click('[data-f=status-save]');
  await fm.waitForSelector('.dlg-board');
  ok(await fm.locator('.dlg-col').count() === 5 && /Делаю: 1/.test(await fm.textContent('.dlg-col[data-status="В работе"] h3')), 'свой статус добавлен; переименование не меняет значение в деле');
  await fm.selectOption('.dlg-cardtask[data-id] select >> nth=0', 'На согласовании');
  await fm.waitForSelector('.dlg-col[data-status="На согласовании"] .dlg-cardtask');
  await fm.click('[data-f=statuses]');
  await fm.locator('.dlg-status-row').last().locator('button:has-text("Убрать")').click();
  await fm.click('[data-f=status-save]');
  await fm.click('.dlg-ask button:not(.primary)');
  ok(await fm.locator('.dlg-status-row').count() === 4, 'без подтверждения статус с делами не убирается');
  await fm.click('[data-f=status-save]');
  await fm.click('.dlg-ask .primary');
  await fm.waitForSelector('.dlg-board');
  ok(await fm.locator('.dlg-col').count() === 4 && await fm.locator('.dlg-col[data-status="Новое"] .dlg-cardtask').count() === 1, 'статус убран, дело перешло в «Новое» и не потерялось');
  const cfg = await fm.evaluate(async (log) => {
    const { fold, statusList } = await import('/src/tasks.ts');
    return { titles: fold(log).map((t) => t.title), ids: statusList(log).map((s) => s.name) };
  }, [...journal.values()]);
  ok(cfg.titles.every(Boolean) && cfg.ids.includes('Делаю'), 'настройка статусов не выглядит делом');
  await fm.click('.dlg-tasks [data-view=week]');
  await fm.click('.dlg-tasks [data-f=close]');
  await fm.reload();
  await fm.click('.dlg-form [data-f="cancel"]');
  await fm.waitForSelector('.dlg-remind-card');
  ok(/Позвонить Вере/.test(await fm.textContent('.dlg-remind')), 'напоминание показано, когда время настало');
  await fm.click('.dlg-remind-card button:has-text("Понятно")');
  await fm.reload();
  await fm.click('.dlg-form [data-f="cancel"]');
  await fm.waitForSelector('#tasks');
  await fm.waitForTimeout(500);
  ok(await fm.locator('.dlg-remind-card').count() === 0, 'прочитанное напоминание не повторяется');
  // Повторы: правила, приглашения и перетаскивание по дням.
  const reps = await fm.evaluate(async () => {
    const r = await import('/src/repeat.ts');
    const m = await import('/src/ics.ts');
    const t = await import('/src/tasks.ts');
    const list = (rule, start, to, except) => r.between(start, r.parseRule(rule, start), start, to, except).join(' ');
    const src = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:r1\r\nSUMMARY:Планёрка\r\nDTSTART:20300107T070000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6\r\nEXDATE:20300109T070000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:r1\r\nRECURRENCE-ID:20300114T070000Z\r\nSUMMARY:Планёрка позже\r\nDTSTART:20300115T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    const events = m.parseIcs(src);
    let log = [];
    for (const i of events) log = [...log, ...m.inviteChanges(i, log, 'me')];
    const again = events.flatMap((i) => m.inviteChanges(i, log, 'me')).length;
    const tasks = t.fold(log);
    const series = tasks.find((x) => x.id === 'ics:r1');
    const out = m.parseIcs(m.toIcs(tasks));
    const monthly = { ...t.BLANK, id: 'x', created: 0, updated: 0, statusSince: 0, author: '', title: 'Отчёт', due: '2030-01-05', repeat: 'FREQ=MONTHLY', doneTo: '2030-02-05' };
    return {
      month31: list('FREQ=MONTHLY;COUNT=3', '2030-01-31', '2030-12-31'),
      last: list('FREQ=MONTHLY;BYDAY=-1FR', '2030-01-25', '2030-03-31'),
      odd: r.parseRule('FREQ=MONTHLY;BYSETPOS=2;BYDAY=MO,TU', '2030-01-07'),
      days: list(series.repeat, series.due, '2030-12-31', series.except),
      again, moved: tasks.find((x) => x.id === 'ics:r1#2030-01-14')?.title,
      ids: (m.toIcs(tasks).match(/RECURRENCE-ID:[0-9TZ]+|EXDATE:[0-9TZ,]+/g) ?? []).join(' '),
      round: out.map((i) => `${i.instance}|${i.repeat}|${i.except.join(',')}`),
      due: t.dueNow(monthly, '2030-06-01'),
    };
  });
  ok(reps.month31 === '2030-01-31 2030-03-31 2030-05-31' && reps.last === '2030-01-25 2030-02-22 2030-03-29' && reps.odd === null, `повторы: 31-е число, последняя пятница, непонятное правило не угадывается (${reps.month31}; ${reps.last})`);
  ok(reps.days === '2030-01-07 2030-01-16 2030-01-21 2030-01-23' && reps.moved === 'Планёрка позже' && reps.again === 0, `приглашение с повтором: EXDATE и изменённый раз, повторно ничего не плодится (${reps.days}; ${reps.again})`);
  ok(reps.round.some((x) => x === '|FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6|2030-01-09') && reps.ids.includes('RECURRENCE-ID:20300114T070000Z') && reps.round.some((x) => x.startsWith('2030-01-14|')), `повтор выгружается в .ics и читается обратно (${reps.round.join(' ; ')})`);
  ok(reps.due === '2030-03-05', `у повторяющегося дела срок это ближайший неотмеченный раз (${reps.due})`);
  // Часы стоят: записи одной миллисекунды всё равно складываются в порядке создания.
  const frozen = await fm.evaluate(async () => {
    const t = await import('/src/tasks.ts');
    const real = Date.now;
    Date.now = () => 1000;
    try {
      let bad = 0;
      for (let n = 0; n < 50; n++) {
        let log = t.changes('a', null, { title: 'x', except: ['1'] }, 'me');
        log = [...log, ...t.changes('a', t.fold(log)[0], { except: ['1', '2'] }, 'me')];
        const list = [...t.statusChanges([{ id: 'Новое', name: 'А' }], 'me'), ...t.statusChanges([{ id: 'Новое', name: 'Б' }], 'me')];
        if (t.fold(log)[0].except.length !== 2 || t.statusList(list)[0].name !== 'Б') bad++;
      }
      return bad;
    } finally { Date.now = real; }
  });
  ok(frozen === 0, `записи одной миллисекунды не меняются местами (сбоев: ${frozen} из 50)`);
  await fm.click('#calendar');
  await fm.waitForSelector('.dlg-cal-day');
  await fm.click('.dlg-cal-day.today .dlg-cal-num');
  await fm.fill('.dlg-task-form [name=title]', 'Зарядка');
  await fm.selectOption('.dlg-task-form [name=repeat]', 'FREQ=DAILY');
  await fm.click('.dlg-task-form button[type=submit]');
  await fm.waitForSelector('.dlg-cal-day.today .dlg-cal-task:has-text("Зарядка")');
  const daily = () => fm.locator('.dlg-cal-task:has-text("Зарядка")').count();
  const total = await daily();
  ok(total > 1, `ежедневное дело стоит во всех следующих днях (${total})`);
  const days = await fm.evaluate(() => [...document.querySelectorAll('.dlg-cal-day')].map((c) => c.dataset.day));
  const at = days.indexOf(await fm.getAttribute('.dlg-cal-day.today', 'data-day'));
  const count = (i) => fm.locator(`.dlg-cal-day[data-day="${days[i]}"] .dlg-cal-task:has-text("Зарядка")`).count();
  await fm.dragAndDrop(`.dlg-cal-day[data-day="${days[at]}"] .dlg-cal-task:has-text("Зарядка")`, `.dlg-cal-day[data-day="${days[at + 1]}"]`);
  await fm.waitForSelector('.dlg-moved');
  ok(await count(at) === 0 && await count(at + 1) === 2 && await daily() === total, 'перетаскивание переносит только этот раз');
  await fm.click('.dlg-moved button');
  await fm.waitForSelector('.dlg-moved', { state: 'detached' });
  ok(await count(at) === 1 && await count(at + 1) === 1, '«Отменить» возвращает раз на место');
  await fm.click('.dlg-cal-day.today .dlg-cal-task:has-text("Зарядка")');
  await fm.click('[data-f=done-once]');
  await fm.waitForSelector('.dlg-cal-day.today .dlg-cal-task.done:has-text("Зарядка")');
  ok(await count(at + 1) === 1, '«Сделано на этот раз» не закрывает весь ряд');
  await fm.click('.dlg-tasks [data-f=close]');
  // Приглашения и .ics.
  const ics = await fm.evaluate(async () => {
    const m = await import('/src/ics.ts');
    const src = 'BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nTZID:Russian Standard Time\r\nBEGIN:STANDARD\r\nTZOFFSETTO:+0300\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:u1\r\nSUMMARY:Планёрка\\, отдел\r\nDTSTART;TZID=Russian Standard Time:20300110T120000\r\nDTEND;TZID=Europe/Moscow:20300110T130000\r\nLOCATION:Каби\r\n нет 5\r\nBEGIN:VALARM\r\nDESCRIPTION:чужое\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    const [i] = m.parseIcs(src);
    const first = m.inviteChanges(i, [], 'me');
    const again = m.inviteChanges(i, first, 'me');
    const gone = [...first, { uid: 'z', task: 'ics:u1', at: Date.now() + 1, author: 'me', field: 'deleted', value: true }];
    const back = m.inviteChanges(i, gone, 'me');
    const t = (await import('/src/tasks.ts')).fold(first);
    const round = m.parseIcs(m.toIcs(t))[0];
    return { start: i.start.toISOString(), end: i.end.toISOString(), title: i.summary, place: i.location, approx: i.approx, note: i.description, again: again.length, back: back.some((c) => c.field === 'deleted' && c.value === false), round: [round.uid, round.summary, round.start.toISOString()] };
  });
  ok(ics.start === '2030-01-10T09:00:00.000Z' && ics.end === '2030-01-10T10:00:00.000Z' && !ics.approx && ics.title === 'Планёрка, отдел' && ics.place === 'Кабинет 5' && ics.note === '', `приглашение разобрано: пояса Windows и IANA, переносы строк (${JSON.stringify(ics)})`);
  ok(ics.again === 0 && ics.back && ics.round.join('|') === 'u1|Планёрка, отдел|2030-01-10T09:00:00.000Z', 'повторное добавление не плодит дел, удалённая встреча возвращается, выгрузка читается обратно');
  await fm.evaluate(async () => {
    const m = await import('/src/invite-ui.ts');
    const { tasksLog } = await import('/src/backend.ts');
    const ics = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:u2\r\nSUMMARY:Встреча с поставщиком\r\nDTSTART:20300111T070000Z\r\nLOCATION:Переговорная\r\nORGANIZER:mailto:vera@example.test\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    await m.inviteDialog({ log: tasksLog, me: () => 'me', done: () => {} }, new TextEncoder().encode(ics), { id: 'm1', from: 'Вера', subject: 'Встреча', date: 0 });
  });
  await fm.click('.dlg-invite .dlg-btn.primary');
  await fm.waitForSelector('.dlg-invite', { state: 'detached' });
  ok([...journal.values()].some((c) => c.task === 'ics:u2' && c.field === 'title') && [...journal.values()].some((c) => c.task === 'ics:u2' && c.field === 'mails'), '«В календарь» создаёт дело со ссылкой на письмо');
  await fm.close();
  const splash = await browser.newPage();
  await splash.goto(`http://127.0.0.1:${PORT}/?splash=1`);
  await splash.waitForSelector('.ens-splash .ens-logo', { timeout: 3000 });
  ok(true, 'заставка с логотипом ENS-Dialog показывается (?splash=1)');
  await splash.waitForFunction(() => window.__ensSplashDone === true, null, { timeout: 8000 });
  ok(true, 'после заставки выставлен __ensSplashDone');
  // Орфография: письмо, тема и подпись; замена из меню, отмена.
  {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(`http://127.0.0.1:${PORT}/`);
    await p.evaluate(async () => {
      const { composeDialog } = await import('/src/compose-ui.ts');
      composeDialog({ me: 'me@ens.test', fromName: '', send: async () => '', onSent: () => {} }, { to: 'a@ens.test' });
    });
    await p.click('.dlg-compose [name=subject]');
    await p.keyboard.type('Отчот ');
    await p.click('.dlg-compose [name=text]');
    await p.keyboard.type('Направляем грфик работ. ');
    await p.waitForFunction(() => window.__dialog.misspelled().length === 2, null, { timeout: 15000 });
    ok(true, 'орфография: ошибки в теме и тексте письма найдены');
    const point = (word) => p.evaluate((w) => { const r = [...CSS.highlights.get('ens-spell')].find((r) => r.toString() === w).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, word);
    const inside = async (pt, sel) => { const b = await p.locator(sel).boundingBox(); return pt.x > b.x && pt.x < b.x + b.width && pt.y > b.y && pt.y < b.y + b.height; };
    const pt = await point('грфик');
    ok(await inside(pt, '.dlg-compose [name=text]') && await inside(await point('Отчот'), '.dlg-compose [name=subject]'), 'орфография: черта лежит на своих полях');
    await p.mouse.click(pt.x, pt.y, { button: 'right' });
    await p.click('.ctx-input span:text-is("график")');
    ok((await p.inputValue('.dlg-compose [name=text]')) === 'Направляем график работ. ', 'орфография: слово заменено');
    await p.keyboard.press('Control+KeyZ');
    ok((await p.inputValue('.dlg-compose [name=text]')).includes('грфик'), 'орфография: замена отменяется');
    await p.fill('.dlg-compose [name=text]', 'Отпуск согласно приказа перенесён. ');
    await p.click('.dlg-compose [data-f=check]');
    await p.waitForSelector('.ens-check button:text("Подключить модуль")');
    ok((await p.textContent('.ens-check')).includes('Найдено мест: 1'), 'проверка по кнопке: правило в письме');
    await p.click('.ens-check button:text("Закрыть")');
    await p.click('.dlg-compose [data-f=sig]');
    await p.click('.dlg-sig-edit');
    await p.keyboard.type('С уважением, инжинер ');
    await p.waitForFunction(() => window.__dialog.misspelled().includes('инжинер'));
    const q = await point('инжинер');
    await p.mouse.click(q.x, q.y, { button: 'right' });
    await p.click('.ctx-input span:text-is("инженер")');
    ok((await p.textContent('.dlg-sig-edit')).includes('инженер'), 'орфография: замена в подписи');
    await p.close();
  }

} finally {
  await browser.close();
  server.kill();
}
if (failed) { console.log(`Провалено: ${failed}`); process.exit(1); }
console.log('Все проверки ENS-Dialog пройдены');
