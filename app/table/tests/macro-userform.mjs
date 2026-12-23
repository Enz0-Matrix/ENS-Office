// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: окно формы VBA в браузере. Форма и код задаются здесь же, чужие файлы не нужны.
// Запуск: npx vite --port 5173; node tests/macro-userform.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const VBA = '/@fs' + fileURLToPath(new globalThis.URL('../../shared/src/vba/', import.meta.url));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

await page.evaluate(async (VBA) => {
  const [{ parseModule }, { Interpreter }, { FormView }] = await Promise.all([import(VBA + 'parser.ts'), import(VBA + 'interpreter.ts'), import('/src/macro-form.ts')]);
  const control = (type, name, top, extra = {}) => ({ type, name, left: 10, top, width: 120, height: 18, tabIndex: 0, visible: true, enabled: true, locked: false, multiline: false, ...extra });
  const def = { name: 'frm', caption: 'Проба', width: 200, height: 150, controls: [control('TextBox', 'txt', 10), control('Label', 'lbl', 40), control('CommandButton', 'ok', 70, { caption: 'Готово' }), control('CheckBox', 'chk', 100, { caption: 'Скрыть' })] };
  const code = `Private Sub txt_Change()\nlbl.Caption = "Привет, " & txt.Text\nEnd Sub\nPrivate Sub chk_Click()\ntxt.PasswordChar = IIf(chk.Value, "*", "")\nEnd Sub\nPrivate Sub ok_Click()\nresult = txt.Text\nUnload Me\nEnd Sub`;
  const it = new Interpreter([parseModule('Public result As String\nFunction Main() As String\nfrm.Show\nMain = result\nEnd Function', 'M'), parseModule(code, 'frm')], { forms: [def] });
  const gen = it.run('Main');
  let step = gen.next();
  let view;
  window.__form = (async () => {
    while (!step.done) {
      if (step.value.type === 'form') {
        if (!view) { view = new FormView(step.value.form); document.body.append(view.element); }
        const event = await view.next();
        step = gen.next(event);
      } else step = gen.next(undefined);
    }
    view.element.remove();
    return step.value;
  })();
}, VBA);
await page.waitForSelector('.vba-form');
await page.fill('.vba-form [data-control="txt"] input', 'мир');
await page.waitForTimeout(100);
ok(await page.locator('.vba-form [data-control="lbl"]').textContent() === 'Привет, мир', 'Change обновляет подпись');
await page.check('.vba-form [data-control="chk"] input');
await page.waitForTimeout(100);
ok(await page.locator('.vba-form [data-control="txt"] input').getAttribute('type') === 'password', 'PasswordChar из кода');
await page.click('.vba-form [data-control="ok"] button');
ok(await page.evaluate(() => window.__form) === 'мир', 'кнопка выполняет код и закрывает форму');
ok(await page.locator('.vba-form').count() === 0, 'окно убрано');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
