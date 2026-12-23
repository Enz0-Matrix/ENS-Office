// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: письма из макроса только черновиками и с согласия. Запуск: node tests/vba-mail.mjs
import { draftHow, emlFile, mailtoLink, openDrafts } from '../src/macro-mail.ts';
import { OutlookObj } from '../src/vba/mail.ts';
import { parseModule } from '../../shared/src/vba/parser.ts';
import { Interpreter } from '../../shared/src/vba/interpreter.ts';

let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`FAIL ${what}`); } };

/** Макрос с Outlook: черновики, которые он просил показать или отправить. */
function compose(body) {
  const drafts = new Set();
  let sent = false;
  const out = new OutlookObj({ decimal: ',', add: (d, send) => { drafts.add(d); sent ||= send; } });
  const it = new Interpreter([parseModule(`Sub T()\nSet ol = CreateObject("Outlook.Application")\n${body}\nEnd Sub`)], { create: (t) => (t === 'Outlook.Application' ? out : undefined) });
  const gen = it.run('T');
  let error = 0;
  try { let step = gen.next(); while (!step.done) step = gen.next(0); } catch (e) { error = e.number; }
  return { drafts: [...drafts].map((d) => d()), sent, error };
}

let r = compose(`With ol.CreateItem(0)
.To = "a@example.ru; Иван Петров <ivan@example.ru>"
.CC = "c@example.ru"
.Subject = "Отчёт за декабрь"
.Body = "Добрый день!" & vbCrLf & "Итого: 5"
.Display
.Body = .Body & "."
.Send
End With`);
const d = r.drafts[0];
ok(r.drafts.length === 1 && r.sent && d.to.length === 2 && d.body.endsWith('5.'), `один черновик с окончательным текстом: ${JSON.stringify(r)}`);
ok(mailtoLink(d) === `mailto:a@example.ru,ivan@example.ru?cc=c@example.ru&subject=${encodeURIComponent('Отчёт за декабрь')}&body=${encodeURIComponent('Добрый день!\r\nИтого: 5.')}`, mailtoLink(d));
ok(!mailtoLink({ ...d, to: ['x@y.ru?attach=/etc/passwd&body=1'] }).includes('?attach'), 'адрес не дописывает параметры ссылки');
r = compose('Set m = ol.CreateItem(olMailItem)\nm.Recipients.Add "a@example.ru"\nSet c = m.Recipients.Add("b@example.ru")\nc.Type = 3\nm.Attachments.Add "/d/отчёт.pdf"\nm.Display');
// olMailItem вне Excel не определён и равен Empty, то есть тоже 0.
ok(r.drafts[0].to.join() === 'a@example.ru' && r.drafts[0].bcc.join() === 'b@example.ru' && r.drafts[0].attachments.join() === '/d/отчёт.pdf' && !r.sent, `получатели и вложение: ${JSON.stringify(r.drafts)}`);
ok(compose('Set m = ol.CreateItem(0)\nm.To = "a@b.ru"').drafts.length === 0, 'без Display и Send письма нет');
ok(compose('Set m = ol.CreateItem(1)').error === 438 && compose('ol.CreateItem(0).SentOnBehalfOfName = "x"').error === 438 && compose('Set n = ol.GetNamespace("MAPI")').error === 438, 'прочее не поддерживается');

const file = r.drafts[0];
ok(draftHow(d) === 'link' && draftHow(file) === 'file' && draftHow({ ...d, body: 'я'.repeat(2000) }) === 'file' && draftHow({ ...d, html: '<p>1</p>' }) === 'file', 'ссылка или файл');
const eml = new TextDecoder().decode(emlFile({ ...file, subject: `Тема\r\nBcc: z@z.ru ${'длинная '.repeat(20)}`, body: 'Привет' }, [{ name: 'отчёт.pdf', bytes: new Uint8Array([1, 2, 3]) }], 'B'));
ok(eml.includes('X-Unsent: 1') && eml.includes('To: a@example.ru\r\nBcc: b@example.ru') && !/^Bcc: z@z/m.test(eml), 'заголовки без подстановки');
ok(eml.split('\r\n').every((l) => l.length <= 200) && eml.includes("filename*=UTF-8''%D0%BE") && eml.includes('AQID') && eml.endsWith('--B--\r\n'), 'вложение в файле письма');
ok(Buffer.from(eml.match(/Content-Type: text\/plain[^\n]*\n[^\n]*\n\r\n([A-Za-z0-9+/=]+)/)[1], 'base64').toString() === 'Привет', 'текст письма');

// Показ черновиков.
async function open(drafts, answers, { mail = 'ask', desktop = true, attach = new Uint8Array([1]) } = {}) {
  const log = [];
  const result = await openDrafts(drafts, {
    desktop, policy: () => ({ mail }),
    ask: async () => { log.push('ask'); return answers.shift() ?? false; },
    attach: async () => attach,
    openLink: async (u) => { log.push(u.slice(0, 7)); },
    openFile: async (n) => { log.push(n); return true; },
  });
  return { ...result, log };
}
let o = await open([d, file], [true, true]);
ok(o.opened === 2 && o.log.join() === 'ask,mailto:,ask,письмо.eml', `${o.log}`);
o = await open([d, d, d], [false, true]);
ok(o.opened === 0 && o.declined === 3 && o.log.length === 1, 'после отказа не спрашиваем');
o = await open([d], [true], { mail: 'deny' });
ok(!o.log.length && o.failed.length === 1, 'политика запрещает');
o = await open([file], [true], { attach: 70 });
ok(o.opened === 0 && /не разрешено/.test(o.failed[0]), `вложение без разрешения: ${o.failed}`);
o = await open([file], [true], { desktop: false });
ok(o.opened === 0 && o.failed.length === 1, 'вложения в браузере недоступны');

console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
